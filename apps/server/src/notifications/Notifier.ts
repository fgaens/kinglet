import type {
  AccountId,
  AppNotification,
  AssistantThread,
  AttentionReason,
  MailboxId,
  NewMailItem,
  ThreadId,
  ThreadStatus,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, PubSub, Semaphore, Stream } from "effect";
import { AgentEvents } from "../agents/AgentEvents.ts";
import { AgentStore } from "../agents/AgentStore.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { MailStore, type StoredMessage } from "../mail/MailStore.ts";
import { SenderStore } from "../mail/SenderStore.ts";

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

const toItem = (message: StoredMessage): NewMailItem => ({
  messageId: message.summary.id,
  accountId: message.summary.accountId,
  from: senderOf(message),
  subject: message.summary.subject,
});

const make = Effect.gen(function* () {
  const mailStore = yield* MailStore;
  const mailEvents = yield* MailEvents;
  const screener = yield* MailScreener;
  const senders = yield* SenderStore;
  const agentStore = yield* AgentStore;
  const agentEvents = yield* AgentEvents;
  const pubsub = yield* PubSub.sliding<AppNotification>(256);
  const publish = (notification: AppNotification) =>
    PubSub.publish(pubsub, notification).pipe(Effect.asVoid);

  const watermarks: Map<MailboxId, number> = yield* mailStore.inboxWatermarks;
  const snapshot = (thread: AssistantThread, previous?: ThreadSnapshot): ThreadSnapshot => ({
    status: thread.status,
    turns: thread.status._tag === "idle" ? thread.usage.turns : (previous?.turns ?? 0),
  });
  const snapshots = new Map<ThreadId, ThreadSnapshot>(
    (yield* agentStore.listThreads).map((thread) => [thread.id, snapshot(thread)] as const),
  );
  const mailLock = Semaphore.makeUnsafe(1);
  const threadLock = Semaphore.makeUnsafe(1);

  const checkInbox = (accountId: AccountId) =>
    mailLock.withPermits(1)(
      Effect.gen(function* () {
        const inbox = yield* mailStore.findMailboxByRole(accountId, "inbox");
        if (Option.isNone(inbox)) return;
        const id = inbox.value.id;
        const mark = watermarks.get(id);
        if (mark === undefined) {
          const bounds = yield* mailStore.uidBounds(id);
          watermarks.set(id, bounds.max ?? 0);
          return;
        }
        const arrived = yield* mailStore.inboxMessagesAbove(id, mark);
        const last = arrived.at(-1);
        if (last === undefined) return;
        watermarks.set(id, last.uid);
        const unread = arrived.filter((message) => !message.summary.flags.seen);
        if (unread.length === 0) return;
        const muted = new Set((yield* mailStore.mutedInboxMessages).map((match) => match.id));
        const unmuted = unread.filter((message) => !muted.has(message.summary.id));
        if (unmuted.length === 0) return;
        yield* screener.screen;
        const screened = yield* screener.hiddenAmong(unmuted.map((message) => message.summary.id));
        const elsewhere = yield* senders.outsideImboxAmong(
          unmuted.map((message) => message.summary.id),
        );
        const fresh = unmuted.filter(
          (message) => !screened.has(message.summary.id) && !elsewhere.has(message.summary.id),
        );
        if (fresh.length === 0) return;
        yield* publish({ _tag: "NewMail", messages: fresh.map(toItem) });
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

  const checkThreads = threadLock.withPermits(1)(
    Effect.gen(function* () {
      const threads = yield* agentStore.listThreads;
      const notifications = threads.flatMap((thread) => {
        const notification = attentionFor(thread);
        return notification === null ? [] : [notification];
      });
      const next = threads.map(
        (thread) => [thread.id, snapshot(thread, snapshots.get(thread.id))] as const,
      );
      snapshots.clear();
      for (const [id, entry] of next) snapshots.set(id, entry);
      yield* Effect.forEach(notifications, publish, { discard: true });
    }),
  );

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

export class Notifier extends Context.Service<Notifier, Effect.Success<typeof make>>()(
  "kinglet/notifications/Notifier",
) {
  static readonly layer = Layer.effect(Notifier, make);
}
