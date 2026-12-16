import {
  isNewMailRun,
  type AccountId,
  type AppNotification,
  type AssistantThread,
  type AttentionReason,
  type NewMailItem,
  type ThreadId,
  type ThreadStatus,
} from "@kinglet/contracts";
import { Context, Duration, Effect, Layer, Option, PubSub, Semaphore, Stream } from "effect";
import { AgentEvents } from "../agents/AgentEvents.ts";
import { AgentStore } from "../agents/AgentStore.ts";
import { AgentThreads, type FailedRun } from "../agents/AgentThreads.ts";
import { MailTriage } from "../agents/MailTriage.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { MailStore, type StoredMessage } from "../mail/MailStore.ts";
import { MailWatch } from "../mail/MailWatch.ts";
import { SenderStore } from "../mail/SenderStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { newMailVerdict, smartVerdict } from "./newMailPolicy.ts";

export interface ThreadSnapshot {
  readonly status: ThreadStatus;
  readonly turns: number;
}

export const attentionReason = (
  previous: ThreadSnapshot | undefined,
  next: ThreadSnapshot,
): AttentionReason | null => {
  const before = previous?.status._tag;
  switch (next.status._tag) {
    case "awaitingApproval":
      return before === "awaitingApproval" ? null : "approval";
    case "awaitingAnswer":
      return before === "awaitingAnswer" ? null : "question";
    case "error":
      return before === "error" ? null : "failed";
    case "idle":
      return next.turns > (previous?.turns ?? 0) ? "finished" : null;
    case "running":
      return null;
  }
};

const senderOf = (message: StoredMessage) => {
  const sender = message.summary.from[0];
  if (sender === undefined) return "Unknown sender";
  return sender.name.trim() === "" ? sender.address : sender.name;
};

const toItem = (message: StoredMessage, reason: string | null = null): NewMailItem => ({
  messageId: message.summary.id,
  accountId: message.summary.accountId,
  from: senderOf(message),
  subject: message.summary.subject,
  reason: reason === null || reason.trim() === "" ? null : reason,
});

export interface NotifierOptions {
  readonly smartTimeout: Duration.Input;
}

export const SMART_TIMEOUT: Duration.Input = "60 seconds";

const make = (options: NotifierOptions) =>
  Effect.gen(function* () {
    const mailStore = yield* MailStore;
    const mailEvents = yield* MailEvents;
    const screener = yield* MailScreener;
    const senders = yield* SenderStore;
    const watch = yield* MailWatch;
    const triage = yield* MailTriage;
    const settings = yield* ServerSettingsStore;
    const agentStore = yield* AgentStore;
    const agentEvents = yield* AgentEvents;
    const agentThreads = yield* AgentThreads;
    const scope = yield* Effect.scope;
    const pubsub = yield* PubSub.sliding<AppNotification>(256);
    const publish = (notification: AppNotification) =>
      PubSub.publish(pubsub, notification).pipe(Effect.asVoid);

    const watermarks = yield* mailStore.inboxWatermarks;
    const snapshot = (thread: AssistantThread, previous?: ThreadSnapshot): ThreadSnapshot => ({
      status: thread.status,
      turns: thread.status._tag === "idle" ? thread.usage.turns : (previous?.turns ?? 0),
    });
    const snapshots = new Map<ThreadId, ThreadSnapshot>(
      (yield* agentStore.listThreads).map((thread) => [thread.id, snapshot(thread)] as const),
    );
    const mailLock = Semaphore.makeUnsafe(1);
    const threadLock = Semaphore.makeUnsafe(1);

    const notifySmart = (messages: ReadonlyArray<StoredMessage>) =>
      Effect.gen(function* () {
        const labels = yield* triage.labelsFor(messages.map((message) => message.summary.id)).pipe(
          Effect.timeoutOption(options.smartTimeout),
          Effect.map(Option.getOrElse(() => new Map())),
          Effect.catchCause((cause) =>
            Effect.logWarning("Smart notification triage failed", cause).pipe(Effect.as(new Map())),
          ),
        );
        const items = messages.flatMap((message) => {
          const label = labels.get(message.summary.id);
          if (smartVerdict(label?.category) === "skip") return [];
          return [toItem(message, label?.reason ?? null)];
        });
        if (items.length > 0) yield* publish({ _tag: "NewMail", messages: items });
      });

    const checkInbox = (accountId: AccountId) =>
      mailLock.withPermits(1)(
        Effect.gen(function* () {
          const arrived = yield* mailStore.inboxArrivals(watermarks, accountId);
          if (arrived.length === 0) return;
          const watched = yield* watch.matchAmong(arrived.map((message) => message.summary.id));
          const unread = arrived.filter((message) => !message.summary.flags.seen);
          if (unread.length === 0) return;
          const ids = unread.map((message) => message.summary.id);
          const muted = new Set((yield* mailStore.mutedInboxMessages).map((match) => match.id));
          yield* screener.screen;
          const screened = yield* screener.hiddenAmong(ids);
          const routing = yield* senders.routingAmong(ids);
          const policy = (yield* settings.get).notifications.newMail;
          const verdicts = unread.map((message) => {
            const route = routing.get(message.summary.id);
            return {
              message,
              verdict: newMailVerdict(policy, {
                destination: route?.destination ?? "imbox",
                preference: route?.notify ?? "default",
                screenedOut: screened.has(message.summary.id),
                muted: muted.has(message.summary.id),
                watched: watched.has(message.summary.id),
              }),
            };
          });
          const now = verdicts.filter((entry) => entry.verdict === "notify");
          if (now.length > 0) {
            yield* publish({
              _tag: "NewMail",
              messages: now.map((entry) => toItem(entry.message)),
            });
          }
          const later = verdicts
            .filter((entry) => entry.verdict === "triage")
            .map((entry) => entry.message);
          if (later.length > 0) yield* notifySmart(later).pipe(Effect.forkIn(scope));
        }),
      );

    const attentionFor = (thread: AssistantThread): AppNotification | null => {
      const reason = attentionReason(snapshots.get(thread.id), snapshot(thread));
      if (reason === null) return null;
      return {
        _tag: "ThreadAttention",
        threadId: thread.id,
        title: thread.title,
        provider: thread.provider,
        reason,
        message: thread.status._tag === "error" ? thread.status.message : null,
      };
    };

    const finishedRunOnNewMail = (thread: AssistantThread) =>
      thread.ruleId === null
        ? Effect.succeed(false)
        : agentStore.listItems(thread.id).pipe(
            Effect.map((items) => {
              const last = items.findLast((item) => item._tag === "UserMessage");
              return last?._tag === "UserMessage" && isNewMailRun(last.run);
            }),
          );

    const checkThreads = threadLock.withPermits(1)(
      Effect.gen(function* () {
        const threads = yield* agentStore.listThreads;
        const enabled = (yield* settings.get).notifications.assistant;
        const notifications: Array<AppNotification> = [];
        for (const thread of threads) {
          const notification = attentionFor(thread);
          if (notification === null || notification._tag !== "ThreadAttention") continue;
          if (!enabled[notification.reason]) continue;
          if (notification.reason === "finished" && (yield* finishedRunOnNewMail(thread))) continue;
          notifications.push(notification);
        }
        const next = threads.map(
          (thread) => [thread.id, snapshot(thread, snapshots.get(thread.id))] as const,
        );
        snapshots.clear();
        for (const [id, entry] of next) snapshots.set(id, entry);
        yield* Effect.forEach(notifications, publish, { discard: true });
      }),
    );

    const announceFailedRun = (failed: FailedRun) =>
      Effect.gen(function* () {
        if (!(yield* settings.get).notifications.assistant.failed) return;
        const stored = yield* agentStore.getThread(failed.threadId);
        if (Option.isNone(stored)) return;
        yield* publish({
          _tag: "ThreadAttention",
          threadId: failed.threadId,
          title: stored.value.thread.title,
          provider: stored.value.thread.provider,
          reason: "failed",
          message: failed.message,
        });
      });

    yield* agentThreads.failedRuns.pipe(Stream.runForEach(announceFailedRun), Effect.forkScoped);

    yield* mailEvents.stream.pipe(
      Stream.filter((event) => event._tag === "MessagesChanged"),
      Stream.runForEach((event) =>
        checkInbox(event.accountId).pipe(
          Effect.catchDefect((defect) => Effect.logError("Mail notification check failed", defect)),
        ),
      ),
      Effect.forkScoped,
    );

    yield* agentEvents.stream.pipe(
      Stream.filter((event) => event._tag === "ThreadsChanged"),
      Stream.runForEach(() =>
        checkThreads.pipe(
          Effect.catchDefect((defect) =>
            Effect.logError("Assistant notification check failed", defect),
          ),
        ),
      ),
      Effect.forkScoped,
    );

    return { stream: Stream.fromPubSub(pubsub) };
  });

export class Notifier extends Context.Service<Notifier, Effect.Success<ReturnType<typeof make>>>()(
  "kinglet/notifications/Notifier",
) {
  static readonly layerWith = (options: NotifierOptions) => Layer.effect(Notifier, make(options));
  static readonly layer = Notifier.layerWith({ smartTimeout: SMART_TIMEOUT });
}
