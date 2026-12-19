import {
  isNewMailRun,
  type AppNotification,
  type AssistantThread,
  type AttentionReason,
  type ThreadId,
  type ThreadStatus,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, PubSub, Semaphore, Stream } from "effect";
import { AgentEvents } from "../agents/AgentEvents.ts";
import { AgentStore } from "../agents/AgentStore.ts";
import { AgentThreads, type FailedRun } from "../agents/AgentThreads.ts";
import { MailArrivals } from "../mail/MailArrivals.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";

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

const make = Effect.gen(function* () {
  const arrivals = yield* MailArrivals;
  const settings = yield* ServerSettingsStore;
  const agentStore = yield* AgentStore;
  const agentEvents = yield* AgentEvents;
  const agentThreads = yield* AgentThreads;
  const pubsub = yield* PubSub.sliding<AppNotification>(256);
  const publish = (notification: AppNotification) =>
    PubSub.publish(pubsub, notification).pipe(Effect.asVoid);

  const snapshot = (thread: AssistantThread, previous?: ThreadSnapshot): ThreadSnapshot => ({
    status: thread.status,
    turns: thread.status._tag === "idle" ? thread.usage.turns : (previous?.turns ?? 0),
  });
  const snapshots = new Map<ThreadId, ThreadSnapshot>(
    (yield* agentStore.listThreads).map((thread) => [thread.id, snapshot(thread)] as const),
  );
  const threadLock = Semaphore.makeUnsafe(1);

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

  return { stream: Stream.merge(Stream.fromPubSub(pubsub), arrivals.announcements) };
});

export class Notifier extends Context.Service<Notifier, Effect.Success<typeof make>>()(
  "kinglet/notifications/Notifier",
) {
  static readonly layer = Layer.effect(Notifier, make);
}
