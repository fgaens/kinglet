import {
  MailError,
  type ConversationId,
  type IsoDateTime,
  type MessageId,
  type WatchedConversation,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option } from "effect";
import * as NodeCrypto from "node:crypto";
import { MailEvents } from "./MailEvents.ts";
import { MailStore } from "./MailStore.ts";

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const events = yield* MailEvents;

  const watch = Effect.fn("MailWatch.watch")(function* (messageId: MessageId) {
    const found = yield* store.getMessage(messageId);
    if (Option.isNone(found)) {
      return yield* new MailError({ reason: "notFound", message: "Message not found" });
    }
    const message = found.value;
    const body = yield* store.getBody(messageId);
    const headers = [
      ...new Set([
        ...[message.messageIdHeader, message.inReplyTo].filter((value) => value !== null),
        ...Option.match(body, { onNone: () => [], onSome: (value) => value.references }),
      ]),
    ];
    if (headers.length === 0) {
      return yield* new MailError({
        reason: "protocol",
        message: "This message has no Message-ID, so Kinglet cannot follow its replies",
      });
    }
    const accountId = message.summary.accountId;
    const existing = yield* store.findWatchedConversation(accountId, headers);
    const id = Option.getOrElse(existing, () => NodeCrypto.randomUUID() as ConversationId);
    if (Option.isNone(existing)) {
      yield* store.createWatchedConversation({
        id,
        accountId,
        subject: message.summary.subject,
        watchedAt: new Date().toISOString() as IsoDateTime,
      });
    }
    yield* store.addWatchedMessageIds(id, headers);
    yield* events.publish({ _tag: "WatchedChanged" });
    const conversation = (yield* store.listWatchedConversations).find((entry) => entry.id === id);
    if (conversation === undefined) {
      return yield* new MailError({ reason: "notFound", message: "Conversation not found" });
    }
    return conversation satisfies WatchedConversation;
  });

  const unwatch = Effect.fn("MailWatch.unwatch")(function* (id: ConversationId) {
    const removed = yield* store.deleteWatchedConversation(id);
    if (!removed) {
      return yield* new MailError({ reason: "notFound", message: "Conversation is not watched" });
    }
    yield* events.publish({ _tag: "WatchedChanged" });
  });

  const matchAmong = Effect.fn("MailWatch.matchAmong")(function* (ids: ReadonlyArray<MessageId>) {
    const matches = yield* store.watchedAmong(ids);
    yield* Effect.forEach(
      matches,
      (match) => store.addWatchedMessageIds(match.conversationId, match.headers),
      { discard: true },
    );
    return new Set(matches.map((match) => match.id));
  });

  return { watch, unwatch, list: store.listWatchedConversations, matchAmong };
});

export class MailWatch extends Context.Service<MailWatch, Effect.Success<typeof make>>()(
  "kinglet/mail/MailWatch",
) {
  static readonly layer = Layer.effect(MailWatch, make);
}
