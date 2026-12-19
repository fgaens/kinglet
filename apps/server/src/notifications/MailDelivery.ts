import {
  automationPause,
  ruleCovers,
  type AccountId,
  type AutomationHold,
  type DeliveryHold,
  type IsoDateTime,
  type MessageId,
  type MessageTriage,
} from "@kinglet/contracts";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { AgentStore } from "../agents/AgentStore.ts";
import { AgentThreads } from "../agents/AgentThreads.ts";
import { AgentUsage } from "../agents/AgentUsage.ts";
import { CATCH_UP_DAYS, MailAutomation, automationEligibility } from "../agents/MailAutomation.ts";
import { MailTriage } from "../agents/MailTriage.ts";
import {
  DeliveryTimes,
  MailArrivals,
  mergeSettled,
  nothingSettled,
  type Arrival,
  type WaitingArrival,
} from "../mail/MailArrivals.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { MailStore } from "../mail/MailStore.ts";
import { MailWatch } from "../mail/MailWatch.ts";
import { SenderStore } from "../mail/SenderStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { newMailVerdict } from "./newMailPolicy.ts";

export const JOB_EXPIRY: Duration.Input = "24 hours";
export const ARRIVALS_KEPT: Duration.Input = "30 days";
export const PRUNE_EVERY: Duration.Input = "1 hour";
export const HOLD_TIMEOUT: Duration.Input = "2 seconds";

export interface Screened {
  readonly hidden: ReadonlySet<MessageId>;
  readonly denied: ReadonlySet<MessageId>;
}

const iso = (millis: number) => new Date(millis).toISOString() as IsoDateTime;

const make = Effect.gen(function* () {
  const arrivals = yield* MailArrivals;
  const store = yield* MailStore;
  const events = yield* MailEvents;
  const screener = yield* MailScreener;
  const watch = yield* MailWatch;
  const senders = yield* SenderStore;
  const settings = yield* ServerSettingsStore;
  const triage = yield* MailTriage;
  const threads = yield* AgentThreads;
  const agents = yield* AgentStore;
  const usage = yield* AgentUsage;
  const automation = yield* MailAutomation;
  const times = yield* DeliveryTimes;
  const scope = yield* Effect.scope;
  const lock = Semaphore.makeUnsafe(1);
  const wake = yield* Queue.sliding<void>(1);
  const asking = new Set<string>();
  const expiryMillis = Duration.toMillis(JOB_EXPIRY);
  const keptMillis = Duration.toMillis(ARRIVALS_KEPT);
  const pruneMillis = Duration.toMillis(PRUNE_EVERY);
  let prunedAt = 0;

  const stillWaits = Effect.fn("MailDelivery.stillWaits")(function* (
    accountId: AccountId,
    waiting: ReadonlyArray<WaitingArrival>,
    screened: Screened,
  ) {
    const current = yield* settings.get;
    if (!current.assistant.autoTriage) return new Set<string>();
    const ids = waiting.flatMap((entry) =>
      entry.message === null ? [] : [entry.message.summary.id],
    );
    const muted = new Set((yield* store.mutedInboxMessages).map((match) => match.id));
    const routing = yield* senders.routingAmong(ids);
    const watched = new Set((yield* store.watchedAmong(ids)).map((match) => match.id));
    const withRules = current.assistant.rules.some(
      (rule) => rule.onNewMail && ruleCovers(rule, accountId),
    );
    const policy = current.notifications.newMail;
    const cutoff = Date.now() - Duration.toMillis(Duration.days(CATCH_UP_DAYS));
    const kept = new Set<string>();
    for (const entry of waiting) {
      const message = entry.message;
      if (message === null || message.summary.flags.seen || entry.handled) continue;
      if (Date.parse(message.summary.date) < cutoff) continue;
      if (entry.mailboxUidValidity !== entry.uidValidity) continue;
      if (entry.automationUid !== null && entry.uid <= entry.automationUid) continue;
      const id = message.summary.id;
      const route = routing.get(id);
      const destination = route?.destination ?? "imbox";
      const eligibility = automationEligibility(
        {
          muted: muted.has(id),
          hidden: screened.hidden.has(id),
          denied: screened.denied.has(id),
          destination,
        },
        withRules,
      );
      if (eligibility === null) continue;
      if (withRules) {
        kept.add(entry.id);
        continue;
      }
      if (policy !== "smart") continue;
      const verdict = newMailVerdict(policy, {
        destination,
        preference: route?.notify ?? "default",
        screenedOut: screened.hidden.has(id),
        muted: muted.has(id),
        watched: watched.has(id),
      });
      if (verdict === "triage") kept.add(entry.id);
    }
    return kept;
  });

  const admit = Effect.fn("MailDelivery.admit")(function* (
    accountId: AccountId,
    screened: Screened,
  ) {
    const waiting = yield* arrivals.waitingOf(accountId);
    if (waiting.length === 0) return nothingSettled;
    const kept = yield* stillWaits(accountId, waiting, screened);
    return yield* arrivals.admit(
      waiting.flatMap((entry) => (kept.has(entry.id) ? [] : [entry.id])),
    );
  });

  const askSmart = (undecided: ReadonlyArray<Arrival>) =>
    Effect.gen(function* () {
      const fresh = undecided.filter((arrival) => !asking.has(arrival.id));
      if (fresh.length === 0) return;
      for (const arrival of fresh) asking.add(arrival.id);
      const ids = fresh.map((arrival) => arrival.id);
      const messageIds = fresh.flatMap((arrival) =>
        arrival.messageId === null ? [] : [arrival.messageId],
      );
      yield* triage.labelsFor(messageIds).pipe(
        Effect.timeoutOption(times.smartTimeout),
        Effect.map(Option.getOrElse(() => new Map<MessageId, MessageTriage>())),
        Effect.catchCause((cause) =>
          Effect.logWarning("Smart notification triage failed", cause).pipe(
            Effect.as(new Map<MessageId, MessageTriage>()),
          ),
        ),
        Effect.flatMap((labels) => arrivals.decidePending(ids, { labels, final: true })),
        Effect.flatMap(arrivals.publish),
        Effect.ensuring(
          Effect.sync(() => {
            for (const id of ids) asking.delete(id);
          }),
        ),
        Effect.forkIn(scope),
      );
    });

  const check = (accountId: AccountId) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const open = yield* arrivals.unsettled(accountId);
        if (open.length === 0) return;
        const ids = open.flatMap((arrival) =>
          arrival.messageId === null ? [] : [arrival.messageId],
        );
        yield* watch.matchAmong(ids);
        yield* screener.screen;
        const screened: Screened = {
          hidden: yield* screener.hiddenAmong(ids),
          denied: yield* screener.deniedAmong(ids),
        };
        const admitted = yield* admit(accountId, screened);
        const pending = (yield* arrivals.pendingAlerts(accountId)).filter(
          (arrival) => !asking.has(arrival.id),
        );
        const decided = yield* arrivals.decidePending(pending.map((arrival) => arrival.id));
        yield* arrivals.publish(mergeSettled(admitted, decided));
        yield* askSmart(decided.undecided);
        yield* Queue.offer(wake, undefined);
      }),
    );

  const checkSafely = (accountId: AccountId) =>
    check(accountId).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logError("Mail delivery check failed", cause),
      ),
    );

  const holdOf = (arrival: Arrival, holds: ReadonlyMap<AccountId, AutomationHold>) =>
    Effect.gen(function* () {
      const account = holds.get(arrival.accountId)?._tag;
      let noProvider = false;
      let paused = false;
      let awaiting = false;
      if (arrival.processing === "job" && arrival.threadId !== null) {
        const thread = yield* agents.getThread(arrival.threadId);
        const usable = (yield* threads.providerStatuses)
          .filter((status) => status.installed && status.authenticated)
          .map((status) => status.kind);
        noProvider = usable.length === 0;
        if (Option.isSome(thread)) {
          const provider = usable.includes(thread.value.thread.provider)
            ? thread.value.thread.provider
            : usable[0];
          if (provider !== undefined) {
            const windows =
              (yield* usage.snapshot).find((entry) => entry.provider === provider)?.windows ?? [];
            paused = automationPause(windows, new Date()) !== null;
          }
          const status = thread.value.thread.status._tag;
          awaiting = status === "awaitingApproval" || status === "awaitingAnswer";
        }
      }
      const hold: DeliveryHold =
        account === "noAgent" || noProvider
          ? "noAgent"
          : account === "usageLimit" || paused
            ? "usageLimit"
            : account === "agentError"
              ? "agentError"
              : awaiting
                ? "approval"
                : "busy";
      return hold;
    }).pipe(
      Effect.timeoutOption(HOLD_TIMEOUT),
      Effect.map(Option.getOrElse((): DeliveryHold => "busy")),
    );

  const tick = Effect.gen(function* () {
    const now = Date.now();
    const at = iso(now);
    const due = yield* arrivals.dueUnreleased(at);
    const report = yield* SubscriptionRef.get(automation.report);
    const holds = yield* Effect.forEach(due, (arrival) =>
      holdOf(arrival, report.holds).pipe(Effect.map((hold) => ({ id: arrival.id, hold }))),
    );
    const released = holds.length === 0 ? nothingSettled : yield* arrivals.releaseAtDeadline(holds);
    const late = yield* arrivals.dueAlerts(at);
    const decided = yield* arrivals.decidePending(
      late.map((arrival) => arrival.id),
      { final: true },
    );
    const expired = yield* arrivals.expireJobs(iso(now - expiryMillis));
    if (now - prunedAt >= pruneMillis) {
      prunedAt = now;
      yield* arrivals.prune(iso(now - keptMillis));
    }
    yield* arrivals.publish(mergeSettled(released, decided, expired));
  });

  const nextDelay = Effect.gen(function* () {
    const next = yield* arrivals.nextWake;
    const now = Date.now();
    const candidates = [
      pruneMillis,
      ...(next.deadline === null ? [] : [Date.parse(next.deadline) - now]),
      ...(next.job === null ? [] : [Date.parse(next.job) + expiryMillis - now]),
    ];
    return Duration.millis(Math.max(0, Math.min(...candidates)) + 5);
  });

  const worker = Effect.gen(function* () {
    yield* tick;
    const delay = yield* nextDelay;
    yield* Effect.raceFirst(Effect.sleep(delay), Queue.take(wake));
  }).pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logError("Mail delivery deadline failed", cause).pipe(
            Effect.andThen(Effect.sleep(times.retryAfter)),
          ),
    ),
    Effect.forever,
  );

  const reconcileJobs = Effect.gen(function* () {
    const open = yield* arrivals.openJobs;
    const jobs = new Map<string, Arrival>();
    for (const arrival of open)
      if (arrival.jobId !== null && !jobs.has(arrival.jobId)) jobs.set(arrival.jobId, arrival);
    const settled = [];
    for (const [jobId, arrival] of jobs) {
      const thread =
        arrival.threadId === null ? Option.none() : yield* agents.getThread(arrival.threadId);
      if (Option.isNone(thread)) {
        settled.push(yield* arrivals.endJob(jobId, "unknown"));
        continue;
      }
      if (thread.value.thread.queued.some((entry) => entry.jobId === jobId)) continue;
      const item = (yield* agents.listItems(thread.value.thread.id)).findLast(
        (entry) =>
          (entry._tag === "UserMessage" || entry._tag === "Notice") && entry.jobId === jobId,
      );
      if (item?._tag === "UserMessage" && item.outcome === undefined) continue;
      const outcome =
        (item?._tag === "UserMessage" || item?._tag === "Notice") && item.outcome !== undefined
          ? item.outcome
          : "unknown";
      settled.push(yield* arrivals.endJob(jobId, outcome));
    }
    yield* arrivals.publish(mergeSettled(...settled));
  });

  yield* threads.runEnded.pipe(
    Stream.runForEach((ended) =>
      arrivals.endJob(ended.jobId, ended.outcome).pipe(
        Effect.flatMap(arrivals.publish),
        Effect.andThen(Queue.offer(wake, undefined)),
        Effect.catchCause((cause) => Effect.logError("Mail delivery run end failed", cause)),
      ),
    ),
    Effect.forkScoped({ startImmediately: true }),
  );

  yield* events.stream.pipe(
    Stream.filter((event) => event._tag === "MessagesChanged"),
    Stream.runForEach((event) => checkSafely(event.accountId)),
    Effect.forkScoped({ startImmediately: true }),
  );

  const recover = Effect.gen(function* () {
    yield* reconcileJobs;
    yield* tick;
    for (const account of yield* store.listAccounts) yield* checkSafely(account.id);
  }).pipe(Effect.catchCause((cause) => Effect.logError("Mail delivery recovery failed", cause)));

  yield* recover.pipe(Effect.andThen(worker), Effect.forkScoped);

  return { admit, check, holdOf };
});

export class MailDelivery extends Context.Service<MailDelivery, Effect.Success<typeof make>>()(
  "kinglet/notifications/MailDelivery",
) {
  static readonly layer = Layer.effect(MailDelivery, make);
}
