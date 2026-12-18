import {
  automationPause,
  ruleCovers,
  type AccountId,
  type AgentProviderKind,
  type AutomationHold,
  type IsoDateTime,
  type MailboxId,
  type MailRuleId,
  type MessageId,
} from "@kinglet/contracts";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Schedule,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { ServerConfig } from "../config/ServerConfig.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { MailStore, type StoredMessage } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";
import { ReplyLater } from "../mail/ReplyLater.ts";
import { SenderStore } from "../mail/SenderStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { AgentUsage } from "./AgentUsage.ts";
import { MailRules } from "./MailRules.ts";
import { MailTriage } from "./MailTriage.ts";
import { ReplyDrafts } from "./ReplyDrafts.ts";
import { TRIAGE_BATCH } from "./triagePrompt.ts";

export const AUTO_DRAFT_BATCH = 10;
export const CATCH_UP_DAYS = 7;
export const RECHECK_EVERY: Duration.Input = "10 minutes";
export const TRIAGE_ATTEMPTS = 3;

export interface MailAutomationOptions {
  readonly recheckEvery: Duration.Input;
}

interface Candidate {
  readonly message: StoredMessage;
  readonly label: boolean;
}

interface Draft {
  readonly id: MessageId;
  readonly provider: AgentProviderKind;
}

type Step = "done" | "more" | AutomationHold;

export interface AutomationReport {
  readonly holds: ReadonlyMap<AccountId, AutomationHold>;
  readonly working: boolean;
  readonly lastTriageAt: IsoDateTime | null;
}

const make = (options: MailAutomationOptions) =>
  Effect.gen(function* () {
    const store = yield* MailStore;
    const events = yield* MailEvents;
    const screener = yield* MailScreener;
    const senders = yield* SenderStore;
    const settings = yield* ServerSettingsStore;
    const triage = yield* MailTriage;
    const rules = yield* MailRules;
    const replyLater = yield* ReplyLater;
    const drafts = yield* ReplyDrafts;
    const usage = yield* AgentUsage;
    const config = yield* ServerConfig;
    const sync = yield* MailSync;
    const lock = Semaphore.makeUnsafe(1);
    const report = yield* SubscriptionRef.make<AutomationReport>({
      holds: new Map(),
      working: false,
      lastTriageAt: null,
    });

    const setWorking = (working: boolean) =>
      SubscriptionRef.update(report, (current) => ({ ...current, working }));

    const recordHold = (accountId: AccountId, hold: AutomationHold | null) =>
      SubscriptionRef.update(report, (current) => {
        if (JSON.stringify(current.holds.get(accountId) ?? null) === JSON.stringify(hold))
          return current;
        const holds = new Map(current.holds);
        if (hold === null) holds.delete(accountId);
        else holds.set(accountId, hold);
        return { ...current, holds };
      });

    const forgetRemoved = Effect.gen(function* () {
      const ids = new Set((yield* store.listAccounts).map((account) => account.id));
      yield* SubscriptionRef.update(report, (current) => ({
        ...current,
        holds: new Map([...current.holds].filter(([accountId]) => ids.has(accountId))),
      }));
    });

    const candidates = Effect.fn("MailAutomation.candidates")(function* (
      messages: ReadonlyArray<StoredMessage>,
      withRules: boolean,
    ) {
      if (messages.length === 0) return [];
      const ids = messages.map((message) => message.summary.id);
      const muted = new Set((yield* store.mutedInboxMessages).map((match) => match.id));
      yield* screener.screen;
      const hidden = yield* screener.hiddenAmong(ids);
      const denied = withRules ? yield* screener.deniedAmong(ids) : new Set<MessageId>();
      const routing = yield* senders.routingAmong(ids);
      return messages.flatMap((message): ReadonlyArray<Candidate> => {
        const id = message.summary.id;
        if (muted.has(id)) return [];
        const destination = routing.get(id)?.destination ?? "imbox";
        if (!hidden.has(id) && destination === "imbox") return [{ message, label: true }];
        return withRules && !denied.has(id) ? [{ message, label: false }] : [];
      });
    });

    const pausedFor = (provider: AgentProviderKind) =>
      usage.snapshot.pipe(
        Effect.map((snapshot) =>
          automationPause(
            snapshot.find((entry) => entry.provider === provider)?.windows ?? [],
            new Date(),
          ),
        ),
      );

    const draftFor = (messageId: MessageId, provider: AgentProviderKind) =>
      replyLater.add([messageId]).pipe(
        Effect.flatMap((added) =>
          Effect.forEach(
            added.ids,
            (id) => drafts.draft(id, provider, { unless: pausedFor(provider) }),
            { discard: true },
          ),
        ),
        Effect.catch((error) => Effect.logWarning("Automatic reply draft skipped", error.message)),
      );

    const failedTurns = new Map<MailboxId, { readonly at: string; readonly count: number }>();

    const failedAgain = (mailboxId: MailboxId, at: string) => {
      const previous = failedTurns.get(mailboxId);
      const count = (previous?.at === at ? previous.count : 0) + 1;
      if (count >= TRIAGE_ATTEMPTS) {
        failedTurns.delete(mailboxId);
        return true;
      }
      failedTurns.set(mailboxId, { at, count });
      return false;
    };

    const step = Effect.fn("MailAutomation.step")(function* (
      accountId: AccountId,
      drafts: Array<Draft>,
    ) {
      const inbox = yield* store.findMailboxByRole(accountId, "inbox");
      if (Option.isNone(inbox) || inbox.value.automationUid === null) return "done" as Step;
      const mailboxId = inbox.value.id;
      const position = { uid: inbox.value.automationUid, uidValidity: inbox.value.uidValidity };
      const moveTo = (uid: number) => store.setAutomationUid(mailboxId, uid, position);
      const newer = yield* store.inboxMessagesAbove(mailboxId, position.uid);
      const newest = newer.at(-1);
      if (newest === undefined) return "done" as Step;
      const assistant = (yield* settings.get).assistant;
      if (!assistant.autoTriage) {
        yield* moveTo(newest.uid);
        return "done" as Step;
      }
      const onNewMail = assistant.rules.filter(
        (rule) => rule.onNewMail && ruleCovers(rule, accountId),
      );
      const cutoff = Date.now() - Duration.toMillis(Duration.days(CATCH_UP_DAYS));
      const handled = yield* store.handledInboxIdsAbove(mailboxId, position.uid);
      const found = yield* candidates(
        newer.filter(
          (message) =>
            !handled.has(message.summary.id) &&
            !message.summary.flags.seen &&
            Date.parse(message.summary.date) >= cutoff,
        ),
        onNewMail.length > 0,
      );
      const batch = found.slice(0, TRIAGE_BATCH);
      const last = batch.at(-1);
      if (last === undefined) {
        yield* moveTo(newest.uid);
        return "done" as Step;
      }
      const more = found.length > batch.length;
      const past = more ? last.message.uid : newest.uid;
      const provider = yield* triage.firstAvailable;
      if (Option.isNone(provider)) return { _tag: "noAgent" } as Step;
      const reason = yield* pausedFor(provider.value);
      if (reason !== null) {
        yield* Effect.logInfo(`Automatic triage paused: ${reason}`);
        return { _tag: "usageLimit", pause: reason } as Step;
      }
      const outcome = yield* setWorking(true).pipe(
        Effect.andThen(
          triage.newMail(
            provider.value,
            batch.map((candidate) => ({
              id: candidate.message.summary.id,
              label: candidate.label,
            })),
          ),
        ),
        Effect.ensuring(setWorking(false)),
      );
      if (outcome._tag === "unavailable") return { _tag: "agentError" } as Step;
      if (outcome._tag === "failed") {
        if (!failedAgain(mailboxId, `${position.uidValidity}:${position.uid}`))
          return { _tag: "agentError" } as Step;
        yield* Effect.logWarning(
          `Automatic triage skipped ${batch.length} messages after ${TRIAGE_ATTEMPTS} failed turns`,
        );
        yield* moveTo(past);
        return more ? ("more" as Step) : ("done" as Step);
      }
      failedTurns.delete(mailboxId);
      yield* SubscriptionRef.update(report, (current) => ({
        ...current,
        lastTriageAt: new Date().toISOString() as IsoDateTime,
      }));
      yield* moveTo(past);
      yield* store.markHandled(
        accountId,
        batch.flatMap((candidate) =>
          candidate.message.messageIdHeader === null ? [] : [candidate.message.messageIdHeader],
        ),
      );

      const picked = new Map<MailRuleId, Array<MessageId>>();
      for (const candidate of batch) {
        const id = candidate.message.summary.id;
        const ruleId = outcome.answers.get(id)?.ruleId ?? null;
        if (ruleId !== null) picked.set(ruleId, [...(picked.get(ruleId) ?? []), id]);
      }
      for (const rule of onNewMail) {
        const ids = picked.get(rule.id);
        if (ids === undefined) continue;
        yield* rules
          .runOnNewMail(rule.id, ids)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning(`Rule ${rule.name} did not start on new mail`, error.message),
            ),
          );
      }

      if (assistant.autoDraft) {
        for (const candidate of batch) {
          const answer = outcome.answers.get(candidate.message.summary.id);
          if (candidate.label && answer?.ruleId === null && answer.label?.category === "reply")
            drafts.push({ id: candidate.message.summary.id, provider: provider.value });
        }
      }
      return more ? ("more" as Step) : ("done" as Step);
    });

    const check = (accountId: AccountId) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const drafts: Array<Draft> = [];
          yield* Effect.gen(function* () {
            let result: Step = "more";
            while (result === "more") result = yield* step(accountId, drafts);
            yield* recordHold(accountId, result === "done" ? null : result);
          }).pipe(
            Effect.onError((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : recordHold(accountId, { _tag: "agentError" }),
            ),
            Effect.ensuring(
              Effect.suspend(() =>
                Effect.forEach(
                  drafts.slice(-AUTO_DRAFT_BATCH),
                  (draft) => draftFor(draft.id, draft.provider),
                  { discard: true },
                ),
              ),
            ),
          );
          yield* rules.resumeHeld;
        }),
      );

    const changes = yield* settings.subscribe;
    let triageOn = (yield* settings.get).assistant.autoTriage;
    yield* changes.pipe(
      Stream.runForEach((next) =>
        Effect.gen(function* () {
          const wasOn = triageOn;
          triageOn = next.assistant.autoTriage;
          if (wasOn || !triageOn) return;
          yield* lock.withPermits(1)(store.clearAutomationUids);
          for (const account of yield* store.listAccounts) yield* sync.trigger(account.id);
        }),
      ),
      Effect.forkScoped,
    );

    const checkSafely = (accountId: AccountId) =>
      check(accountId).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Mail automation check failed", cause)),
      );

    const checkAll = Effect.gen(function* () {
      for (const account of yield* store.listAccounts) yield* checkSafely(account.id);
    });

    const syncedSinceStart = new Set<AccountId>();
    const checkFirstSyncs = Effect.gen(function* () {
      for (const account of yield* store.listAccounts) {
        if (syncedSinceStart.has(account.id)) continue;
        const status = account.syncStatus;
        if (status._tag !== "idle" || status.lastSyncedAt === null) continue;
        if (Date.parse(status.lastSyncedAt) < config.startedAt.getTime()) continue;
        syncedSinceStart.add(account.id);
        yield* checkSafely(account.id);
      }
    });

    yield* events.stream.pipe(
      Stream.runForEach((event) => {
        switch (event._tag) {
          case "MessagesChanged":
            return checkSafely(event.accountId);
          case "AccountsChanged":
            return checkFirstSyncs.pipe(
              Effect.andThen(lock.withPermits(1)(forgetRemoved)),
              Effect.catchCause((cause) =>
                Effect.logWarning("Mail automation check failed", cause),
              ),
            );
          default:
            return Effect.void;
        }
      }),
      Effect.forkScoped,
    );

    yield* checkAll.pipe(
      Effect.repeat(Schedule.spaced(options.recheckEvery)),
      Effect.delay(options.recheckEvery),
      Effect.forkScoped,
    );

    return { check, report };
  });

export class MailAutomation extends Context.Service<
  MailAutomation,
  Effect.Success<ReturnType<typeof make>>
>()("kinglet/agents/MailAutomation") {
  static readonly layerWith = (options: MailAutomationOptions) =>
    Layer.effect(MailAutomation, make(options));
  static readonly layer = MailAutomation.layerWith({ recheckEvery: RECHECK_EVERY });
}
