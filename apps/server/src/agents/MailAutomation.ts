import {
  automationPause,
  ruleCovers,
  type AccountId,
  type AgentProviderKind,
  type AutomationHold,
  type IsoDateTime,
  type MailboxId,
  type MailRule,
  type MailRuleId,
  type MessageId,
  type QueuedMessage,
  type ReplyLaterId,
  type SenderDestination,
  type ThreadId,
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
import { SqlClient } from "effect/sql";
import * as NodeCrypto from "node:crypto";
import { ServerConfig } from "../config/ServerConfig.ts";
import { MailArrivals, nothingSettled } from "../mail/MailArrivals.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { MailStore, type StoredMessage } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";
import { ReplyLater } from "../mail/ReplyLater.ts";
import { ReplyLaterStore } from "../mail/ReplyLaterStore.ts";
import { SenderStore } from "../mail/SenderStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { AgentStore, newItemId, now } from "./AgentStore.ts";
import { AgentThreads } from "./AgentThreads.ts";
import { AgentUsage } from "./AgentUsage.ts";
import { MailRules } from "./MailRules.ts";
import { MailTriage } from "./MailTriage.ts";
import { ReplyDrafts } from "./ReplyDrafts.ts";
import { ruleNewMailText } from "./rulePrompt.ts";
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

interface Drafted {
  readonly id: ReplyLaterId;
  readonly provider: AgentProviderKind;
  readonly created: boolean;
}

interface Batch {
  readonly accountId: AccountId;
  readonly mailboxId: MailboxId;
  readonly from: { readonly uid: number; readonly uidValidity: string | null };
  readonly past: number;
  readonly provider: AgentProviderKind;
  readonly handled: ReadonlyArray<string>;
  readonly runs: ReadonlyArray<readonly [MailRuleId, ReadonlyArray<MessageId>]>;
  readonly drafts: ReadonlyArray<MessageId>;
}

interface PreparedRun {
  readonly rule: MailRule;
  readonly messageIds: ReadonlyArray<MessageId>;
  readonly message: QueuedMessage & { readonly jobId: string };
}

type Step = "done" | "more" | AutomationHold;

export interface EligibilityFacts {
  readonly muted: boolean;
  readonly hidden: boolean;
  readonly denied: boolean;
  readonly destination: SenderDestination;
}

export const automationEligibility = (
  facts: EligibilityFacts,
  withRules: boolean,
): "label" | "rules" | null => {
  if (facts.muted) return null;
  if (!facts.hidden && facts.destination === "imbox") return "label";
  return withRules && !facts.denied ? "rules" : null;
};

export interface AutomationReport {
  readonly holds: ReadonlyMap<AccountId, AutomationHold>;
  readonly working: number;
  readonly lastTriageAt: IsoDateTime | null;
}

const make = (options: MailAutomationOptions) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* MailStore;
    const events = yield* MailEvents;
    const screener = yield* MailScreener;
    const senders = yield* SenderStore;
    const settings = yield* ServerSettingsStore;
    const triage = yield* MailTriage;
    const rules = yield* MailRules;
    const agents = yield* AgentStore;
    const threads = yield* AgentThreads;
    const replyLater = yield* ReplyLater;
    const replyEntries = yield* ReplyLaterStore;
    const drafts = yield* ReplyDrafts;
    const usage = yield* AgentUsage;
    const config = yield* ServerConfig;
    const sync = yield* MailSync;
    const arrivals = yield* MailArrivals;
    const scope = yield* Effect.scope;
    const locks = new Map<AccountId, Semaphore.Semaphore>();
    const removedLock = Semaphore.makeUnsafe(1);
    const report = yield* SubscriptionRef.make<AutomationReport>({
      holds: new Map(),
      working: 0,
      lastTriageAt: null,
    });

    const lockOf = (accountId: AccountId) => {
      const existing = locks.get(accountId);
      if (existing !== undefined) return existing;
      const created = Semaphore.makeUnsafe(1);
      locks.set(accountId, created);
      return created;
    };

    const withEveryLock = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const ids = (yield* store.listAccounts).map((account) => account.id).toSorted();
        return yield* ids.reduceRight(
          (inner, accountId) => lockOf(accountId).withPermits(1)(inner),
          effect,
        );
      });

    const setWorking = (change: number) =>
      SubscriptionRef.update(report, (current) => ({
        ...current,
        working: current.working + change,
      }));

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
        const eligibility = automationEligibility(
          {
            muted: muted.has(id),
            hidden: hidden.has(id),
            denied: denied.has(id),
            destination: routing.get(id)?.destination ?? "imbox",
          },
          withRules,
        );
        return eligibility === null ? [] : [{ message, label: eligibility === "label" }];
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

    const prepareRuns = Effect.fn("MailAutomation.prepareRuns")(function* (batch: Batch) {
      const current = (yield* settings.get).assistant.rules;
      const prepared: Array<PreparedRun> = [];
      for (const [ruleId, ids] of batch.runs) {
        const rule = current.find((entry) => entry.id === ruleId);
        if (rule === undefined || !rule.onNewMail || !ruleCovers(rule, batch.accountId)) continue;
        const order = new Map(ids.map((id, index) => [id, index] as const));
        const messages = (yield* store.getMessages(ids))
          .map((message) => message.summary)
          .toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        if (messages.length === 0) continue;
        prepared.push({
          rule,
          messageIds: messages.map((message) => message.id),
          message: {
            id: newItemId(),
            jobId: NodeCrypto.randomUUID(),
            text: ruleNewMailText(messages),
            run: { ruleId, scope: { messageIds: messages.map((message) => message.id) } },
            createdAt: now(),
          },
        });
      }
      return prepared;
    });

    const startCommitted = (threadId: ThreadId) =>
      threads.startQueued(threadId, { newMailOnly: true }).pipe(
        Effect.andThen(threads.queueChanged(threadId)),
        Effect.catchCause((cause) => Effect.logWarning("Could not start a run on new mail", cause)),
      );

    const commitBatch = Effect.fn("MailAutomation.commitBatch")(function* (
      batch: Batch,
      drafted: Array<Drafted>,
    ) {
      const runs = yield* prepareRuns(batch);
      const entries = (yield* Effect.forEach(
        batch.drafts.slice(-AUTO_DRAFT_BATCH),
        replyLater.prepare,
      )).flatMap((entry) => (Option.isSome(entry) ? [entry.value] : []));
      const at = now();
      const committed = yield* agents.queueLock.withPermits(1)(
        sql.withTransaction(
          Effect.gen(function* () {
            if (!(yield* store.setAutomationUid(batch.mailboxId, batch.past, batch.from)))
              return Option.none();
            if (batch.handled.length > 0) yield* store.markHandled(batch.accountId, batch.handled);
            const threadIds: Array<ThreadId> = [];
            for (const run of runs) {
              const found = yield* agents.findRuleThread(run.rule.id);
              const threadId = Option.isSome(found)
                ? found.value.thread.id
                : (yield* agents.insertThread({
                    provider: batch.provider,
                    mode: "approval-required",
                    title: run.rule.name,
                    contextMessageId: null,
                    ruleId: run.rule.id,
                  })).id;
              yield* agents.enqueueJob(threadId, run.message);
              yield* arrivals.toJob(run.message.jobId, threadId, run.messageIds);
              threadIds.push(threadId);
            }
            const added: Array<Drafted> = [];
            for (const entry of entries) {
              const [id, created] = yield* replyLater.write(entry, at);
              if (yield* replyEntries.setAutoDraftPending(id, batch.provider, at))
                added.push({ id, provider: batch.provider, created });
            }
            const all = [...drafted, ...added];
            const dropped = all.slice(0, -AUTO_DRAFT_BATCH);
            yield* replyEntries.deleteAutoDraftEntries(
              dropped.flatMap((draft) => (draft.created ? [draft.id] : [])),
            );
            yield* replyEntries.clearAutoDrafts(
              dropped.flatMap((draft) => (draft.created ? [] : [draft.id])),
            );
            const settled = yield* arrivals.finishThrough(
              batch.mailboxId,
              batch.from.uidValidity,
              batch.past,
            );
            return Option.some({ threadIds, drafted: all.slice(-AUTO_DRAFT_BATCH), settled });
          }),
        ),
      );
      if (Option.isNone(committed)) return false;
      yield* arrivals.publish(committed.value.settled);
      drafted.splice(0, drafted.length, ...committed.value.drafted);
      for (const threadId of new Set(committed.value.threadIds)) yield* startCommitted(threadId);
      if (entries.length > 0) {
        yield* replyLater.watchSent(batch.accountId);
        yield* replyLater.check;
        yield* replyLater.changed;
      }
      return true;
    });

    const advance = (
      mailboxId: MailboxId,
      uid: number,
      position: { readonly uid: number; readonly uidValidity: string | null },
    ) =>
      Effect.gen(function* () {
        const settled = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              if (!(yield* store.setAutomationUid(mailboxId, uid, position))) return nothingSettled;
              return yield* arrivals.finishThrough(mailboxId, position.uidValidity, uid);
            }),
          )
          .pipe(Effect.orDie);
        yield* arrivals.publish(settled);
      });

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
      drafted: Array<Drafted>,
    ) {
      const inbox = yield* store.findMailboxByRole(accountId, "inbox");
      if (Option.isNone(inbox) || inbox.value.automationUid === null) return "done" as Step;
      const mailboxId = inbox.value.id;
      const position = { uid: inbox.value.automationUid, uidValidity: inbox.value.uidValidity };
      const newer = yield* store.inboxMessagesAbove(mailboxId, position.uid);
      const newest = newer.at(-1);
      if (newest === undefined) return "done" as Step;
      const assistant = (yield* settings.get).assistant;
      if (!assistant.autoTriage) {
        yield* advance(mailboxId, newest.uid, position);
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
        yield* advance(mailboxId, newest.uid, position);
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
      const outcome = yield* Effect.acquireUseRelease(
        setWorking(1),
        () =>
          triage.newMail(
            provider.value,
            batch.map((candidate) => ({
              id: candidate.message.summary.id,
              label: candidate.label,
            })),
          ),
        () => setWorking(-1),
      );
      if (outcome._tag === "unavailable") return { _tag: "agentError" } as Step;
      const nothing = {
        accountId,
        mailboxId,
        from: position,
        past,
        provider: provider.value,
        handled: [],
        runs: [],
        drafts: [],
      } satisfies Batch;
      if (outcome._tag === "failed") {
        if (!failedAgain(mailboxId, `${position.uidValidity}:${position.uid}`))
          return { _tag: "agentError" } as Step;
        yield* Effect.logWarning(
          `Automatic triage skipped ${batch.length} messages after ${TRIAGE_ATTEMPTS} failed turns`,
        );
        yield* commitBatch(nothing, drafted);
        return more ? ("more" as Step) : ("done" as Step);
      }
      failedTurns.delete(mailboxId);
      yield* SubscriptionRef.update(report, (current) => ({
        ...current,
        lastTriageAt: new Date().toISOString() as IsoDateTime,
      }));

      const picked = new Map<MailRuleId, Array<MessageId>>();
      for (const candidate of batch) {
        const id = candidate.message.summary.id;
        const ruleId = outcome.answers.get(id)?.ruleId ?? null;
        if (ruleId !== null) picked.set(ruleId, [...(picked.get(ruleId) ?? []), id]);
      }
      const committed = yield* commitBatch(
        {
          ...nothing,
          handled: batch.flatMap((candidate) =>
            candidate.message.messageIdHeader === null ? [] : [candidate.message.messageIdHeader],
          ),
          runs: onNewMail.flatMap((rule) => {
            const ids = picked.get(rule.id);
            return ids === undefined ? [] : [[rule.id, ids] as const];
          }),
          drafts: assistant.autoDraft
            ? batch.flatMap((candidate) => {
                const answer = outcome.answers.get(candidate.message.summary.id);
                return candidate.label &&
                  answer?.ruleId === null &&
                  answer.label?.category === "reply"
                  ? [candidate.message.summary.id]
                  : [];
              })
            : [],
        },
        drafted,
      );
      if (!committed) return "more" as Step;
      return more ? ("more" as Step) : ("done" as Step);
    });

    const check = (accountId: AccountId) =>
      lockOf(accountId).withPermits(1)(
        Effect.gen(function* () {
          const drafted: Array<Drafted> = [];
          yield* Effect.gen(function* () {
            let result: Step = "more";
            while (result === "more") result = yield* step(accountId, drafted);
            yield* recordHold(accountId, result === "done" ? null : result);
          }).pipe(
            Effect.onError((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : recordHold(accountId, { _tag: "agentError" }),
            ),
            Effect.ensuring(
              Effect.suspend(() =>
                drafted.length === 0 ? Effect.void : drafts.queueAutomatic(drafted),
              ),
            ),
          );
          yield* rules.resumeHeld;
        }),
      );

    const checkSafely = (accountId: AccountId) =>
      check(accountId).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Mail automation check failed", cause)),
      );

    const requested = new Map<AccountId, boolean>();

    const checkUntilCalm = (accountId: AccountId): Effect.Effect<void> =>
      checkSafely(accountId).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            if (requested.get(accountId) !== true) {
              requested.delete(accountId);
              return Effect.void;
            }
            requested.set(accountId, false);
            return checkUntilCalm(accountId);
          }),
        ),
      );

    const checkSoon = (accountId: AccountId) =>
      Effect.suspend(() => {
        if (requested.has(accountId)) {
          requested.set(accountId, true);
          return Effect.void;
        }
        requested.set(accountId, false);
        return Effect.forkIn(checkUntilCalm(accountId), scope).pipe(Effect.asVoid);
      });

    const changes = yield* settings.subscribe;
    let triageOn = (yield* settings.get).assistant.autoTriage;
    yield* changes.pipe(
      Stream.runForEach((next) =>
        Effect.gen(function* () {
          const wasOn = triageOn;
          triageOn = next.assistant.autoTriage;
          if (wasOn || !triageOn) return;
          yield* withEveryLock(store.clearAutomationUids);
          for (const account of yield* store.listAccounts) yield* sync.trigger(account.id);
        }),
      ),
      Effect.forkScoped,
    );

    const checkAll = Effect.gen(function* () {
      for (const account of yield* store.listAccounts) yield* checkSoon(account.id);
    });

    const syncedSinceStart = new Set<AccountId>();
    const checkFirstSyncs = Effect.gen(function* () {
      for (const account of yield* store.listAccounts) {
        if (syncedSinceStart.has(account.id)) continue;
        const status = account.syncStatus;
        if (status._tag !== "idle" || status.lastSyncedAt === null) continue;
        if (Date.parse(status.lastSyncedAt) < config.startedAt.getTime()) continue;
        syncedSinceStart.add(account.id);
        yield* checkSoon(account.id);
      }
    });

    yield* events.stream.pipe(
      Stream.runForEach((event) => {
        switch (event._tag) {
          case "MessagesChanged":
            return checkSoon(event.accountId);
          case "AccountsChanged":
            return checkFirstSyncs.pipe(
              Effect.andThen(removedLock.withPermits(1)(forgetRemoved)),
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
