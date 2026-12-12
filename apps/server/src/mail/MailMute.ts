import {
  MailError,
  type ConversationId,
  type IsoDateTime,
  type MessageId,
  type MutedConversation,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Semaphore, Stream } from "effect";
import * as NodeCrypto from "node:crypto";
import { MailActions } from "./MailActions.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailStore } from "./MailStore.ts";

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const actions = yield* MailActions;
  const events = yield* MailEvents;
  const applying = Semaphore.makeUnsafe(1);

  const apply = applying
    .withPermits(1)(
      Effect.gen(function* () {
        const matches = yield* store.mutedInboxMessages;
        if (matches.length === 0) return;
        yield* Effect.forEach(
          matches,
          (match) => store.addMutedMessageIds(match.conversationId, match.headers),
          { discard: true },
        );
        const unique = (list: ReadonlyArray<(typeof matches)[number]>) => [
          ...new Set(list.map((match) => match.id)),
        ];
        const unread = unique(matches.filter((match) => !match.seen));
        if (unread.length > 0) {
          yield* actions
            .setFlags(unread, { seen: true })
            .pipe(
              Effect.catch((error) => Effect.logWarning("Could not mark muted mail read", error)),
            );
        }
        const accounts = [...new Set(matches.map((match) => match.accountId))];
        const archivable = yield* Effect.filter(accounts, (accountId) =>
          store.findMailboxByRole(accountId, "archive").pipe(Effect.map(Option.isSome)),
        );
        const movable = unique(matches.filter((match) => archivable.includes(match.accountId)));
        if (movable.length > 0) {
          yield* actions
            .move(movable, { _tag: "role", role: "archive" })
            .pipe(
              Effect.catch((error) => Effect.logWarning("Could not archive muted mail", error)),
            );
        }
      }),
    )
    .pipe(
      Effect.catchDefect((defect) => Effect.logError("Applying mutes failed", defect)),
      Effect.withSpan("MailMute.apply"),
    );

  yield* events.stream.pipe(
    Stream.filter((event) => event._tag === "MessagesChanged"),
    Stream.runForEach(() => apply),
    Effect.forkScoped,
  );

  const mute = Effect.fn("MailMute.mute")(function* (messageId: MessageId) {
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
        message: "This message has no Message-ID, so its conversation cannot be muted",
      });
    }
    const accountId = message.summary.accountId;
    const existing = yield* store.findMutedConversation(accountId, headers);
    const id = Option.getOrElse(existing, () => NodeCrypto.randomUUID() as ConversationId);
    if (Option.isNone(existing)) {
      yield* store.createMutedConversation({
        id,
        accountId,
        subject: message.summary.subject,
        mutedAt: new Date().toISOString() as IsoDateTime,
      });
    }
    yield* store.addMutedMessageIds(id, headers);
    yield* apply;
    const conversation = (yield* store.listMutedConversations).find((entry) => entry.id === id);
    if (conversation === undefined) {
      return yield* new MailError({ reason: "notFound", message: "Conversation not found" });
    }
    return conversation satisfies MutedConversation;
  });

  const unmute = Effect.fn("MailMute.unmute")(function* (id: ConversationId) {
    const removed = yield* store.deleteMutedConversation(id);
    if (!removed) {
      return yield* new MailError({ reason: "notFound", message: "Conversation is not muted" });
    }
  });

  return { mute, unmute, list: store.listMutedConversations, apply };
});

export class MailMute extends Context.Service<MailMute, Effect.Success<typeof make>>()(
  "kinglet/mail/MailMute",
) {
  static readonly layer = Layer.effect(MailMute, make);
}
