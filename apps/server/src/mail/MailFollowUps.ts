import {
  FollowUpError,
  type FollowUpId,
  type IsoDateTime,
  type MessageId,
} from "@kinglet/contracts";
import { Context, Data, Effect, Layer, Option, Schedule, Semaphore, Stream } from "effect";
import * as NodeCrypto from "node:crypto";
import { MailEvents } from "./MailEvents.ts";
import { MailStore } from "./MailStore.ts";

export class WaitingError extends Data.TaggedError("WaitingError")<{
  readonly reason: "notFound" | "notSent" | "noMessageId";
  readonly message: string;
}> {}

const DAY = 24 * 60 * 60 * 1000;

const now = () => new Date().toISOString() as IsoDateTime;

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const events = yield* MailEvents;
  const checking = Semaphore.makeUnsafe(1);
  let lastCheck = now();

  const check = checking
    .withPermits(1)(
      Effect.gen(function* () {
        const at = now();
        const replied = yield* store.markRepliedFollowUps(at);
        const newlyDue = yield* store.countFollowUpsDueBetween(lastCheck, at);
        lastCheck = at;
        if (replied > 0 || newlyDue > 0) yield* events.publish({ _tag: "FollowUpsChanged" });
      }),
    )
    .pipe(
      Effect.catchDefect((defect) => Effect.logError("Follow-up check failed", defect)),
      Effect.withSpan("MailFollowUps.check"),
    );

  yield* check.pipe(Effect.repeat(Schedule.spaced("60 seconds")), Effect.forkScoped);
  yield* events.stream.pipe(
    Stream.filter((event) => event._tag === "MessagesChanged"),
    Stream.runForEach(() => check),
    Effect.forkScoped,
  );

  const dismiss = Effect.fn("MailFollowUps.dismiss")(function* (id: FollowUpId) {
    const dismissed = yield* store.dismissFollowUp(id);
    if (!dismissed) {
      return yield* new FollowUpError({ reason: "notFound", message: "Follow-up not found" });
    }
    yield* events.publish({ _tag: "FollowUpsChanged" });
  });

  const sentMessage = Effect.fn("MailFollowUps.sentMessage")(function* (messageId: MessageId) {
    const found = yield* store.getMessage(messageId);
    if (Option.isNone(found)) {
      return yield* new WaitingError({ reason: "notFound", message: "Message not found" });
    }
    const mailbox = yield* store.getMailbox(found.value.summary.mailboxId);
    if (Option.isNone(mailbox) || mailbox.value.role !== "sent") {
      return yield* new WaitingError({
        reason: "notSent",
        message: "Only sent mail can wait for a reply",
      });
    }
    const messageIdHeader = found.value.messageIdHeader;
    if (messageIdHeader === null) {
      return yield* new WaitingError({
        reason: "noMessageId",
        message: "This message has no Message-ID, so a reply to it cannot be recognised",
      });
    }
    return { message: found.value, messageIdHeader };
  });

  const add = Effect.fn("MailFollowUps.add")(function* (messageId: MessageId, days: number) {
    const { message, messageIdHeader } = yield* sentMessage(messageId);
    const addedAt = new Date();
    const id = yield* store.waitForReply({
      id: NodeCrypto.randomUUID() as FollowUpId,
      accountId: message.summary.accountId,
      messageIdHeader,
      subject: message.summary.subject,
      to: [...message.summary.to, ...message.summary.cc],
      sentAt: message.summary.date,
      remindAt: new Date(addedAt.getTime() + days * DAY).toISOString() as IsoDateTime,
      addedAt: addedAt.toISOString() as IsoDateTime,
    });
    const lastReplyAt = yield* store.latestReplyTo(message.summary.accountId, messageIdHeader);
    yield* events.publish({ _tag: "FollowUpsChanged" });
    return { id, lastReplyAt };
  });

  return {
    list: Effect.suspend(() => store.listFollowUps(now())),
    listWaiting: Effect.suspend(() => store.listWaitingFollowUps(now())),
    sentMessage,
    add,
    dismiss,
    check,
  };
});

export class MailFollowUps extends Context.Service<MailFollowUps, Effect.Success<typeof make>>()(
  "kinglet/mail/MailFollowUps",
) {
  static readonly layer = Layer.effect(MailFollowUps, make);
}
