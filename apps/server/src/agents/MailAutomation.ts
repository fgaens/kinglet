import {
  automationPause,
  ruleCovers,
  type AccountId,
  type AgentProviderKind,
  type MailRuleId,
  type MessageId,
} from "@kinglet/contracts";
import { Context, Duration, Effect, Layer, Option, Schedule, Semaphore, Stream } from "effect";
import { ServerConfig } from "../config/ServerConfig.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { MailStore, type StoredMessage } from "../mail/MailStore.ts";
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

export interface MailAutomationOptions {
  readonly recheckEvery: Duration.Input;
}

interface Candidate {
  readonly message: StoredMessage;
  readonly label: boolean;
}

type Step = "done" | "more" | "held";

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
    const lock = Semaphore.makeUnsafe(1);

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

    const step = Effect.fn("MailAutomation.step")(function* (accountId: AccountId) {
      const inbox = yield* store.findMailboxByRole(accountId, "inbox");
      if (Option.isNone(inbox) || inbox.value.automationUid === null) return "done" as Step;
      const mailboxId = inbox.value.id;
      const newer = yield* store.inboxMessagesAbove(mailboxId, inbox.value.automationUid);
      const newest = newer.at(-1);
      if (newest === undefined) return "done" as Step;
      const assistant = (yield* settings.get).assistant;
      if (!assistant.autoTriage) {
        yield* store.setAutomationUid(mailboxId, newest.uid);
        return "done" as Step;
      }
      const onNewMail = assistant.rules.filter(
        (rule) => rule.onNewMail && ruleCovers(rule, accountId),
      );
      const cutoff = Date.now() - Duration.toMillis(Duration.days(CATCH_UP_DAYS));
      const found = yield* candidates(
        newer.filter(
          (message) => !message.summary.flags.seen && Date.parse(message.summary.date) >= cutoff,
        ),
        onNewMail.length > 0,
      );
      const batch = found.slice(0, TRIAGE_BATCH);
      const last = batch.at(-1);
      if (last === undefined) {
        yield* store.setAutomationUid(mailboxId, newest.uid);
        return "done" as Step;
      }
      const more = found.length > batch.length;
      const provider = yield* triage.firstAvailable;
      if (Option.isNone(provider)) return "held" as Step;
      const reason = yield* pausedFor(provider.value);
      if (reason !== null) {
        yield* Effect.logInfo(`Automatic triage paused: ${reason}`);
        return "held" as Step;
      }
      const outcome = yield* triage.newMail(
        provider.value,
        batch.map((candidate) => ({ id: candidate.message.summary.id, label: candidate.label })),
      );
      if (outcome._tag === "unavailable") return "held" as Step;
      yield* store.setAutomationUid(mailboxId, more ? last.message.uid : newest.uid);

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

      if (!assistant.autoDraft) return more ? ("more" as Step) : ("done" as Step);
      const toDraft = batch
        .filter((candidate) => {
          const answer = outcome.answers.get(candidate.message.summary.id);
          return candidate.label && answer?.ruleId === null && answer.label?.category === "reply";
        })
        .map((candidate) => candidate.message.summary.id);
      yield* Effect.forEach(
        toDraft.slice(-AUTO_DRAFT_BATCH),
        (id) => draftFor(id, provider.value),
        { discard: true },
      );
      return more ? ("more" as Step) : ("done" as Step);
    });

    const check = (accountId: AccountId) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          let result: Step = "more";
          while (result === "more") result = yield* step(accountId);
          if ((yield* settings.get).assistant.autoTriage) yield* rules.resumeHeld;
        }),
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

    return { check };
  });

export class MailAutomation extends Context.Service<
  MailAutomation,
  Effect.Success<ReturnType<typeof make>>
>()("kinglet/agents/MailAutomation") {
  static readonly layerWith = (options: MailAutomationOptions) =>
    Layer.effect(MailAutomation, make(options));
  static readonly layer = MailAutomation.layerWith({ recheckEvery: RECHECK_EVERY });
}
