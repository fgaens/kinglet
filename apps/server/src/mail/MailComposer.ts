import {
  ComposeError,
  findPreset,
  isValidEmail,
  threadingHeaders,
  type Draft,
  type FollowUpId,
  type IsoDateTime,
  type SendResult,
} from "@kinglet/contracts";
import { markdownEmailHtml } from "@kinglet/markdown";
import { Context, Effect, Layer, Option } from "effect";
import * as NodeCrypto from "node:crypto";
import { buildMime } from "./compose/buildMime.ts";
import { MailEvents } from "./MailEvents.ts";
import type { MailProviderError } from "./MailProvider.ts";
import { MailStore, type StoredMessage } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";
import { ReplyLaterStore, conversationHeaders } from "./ReplyLaterStore.ts";
import { SenderStore } from "./SenderStore.ts";

const composeError = (
  reason: ComposeError["reason"],
  message: string,
  invalid: ReadonlyArray<string> = [],
) => new ComposeError({ reason, message, invalid: [...invalid] });

const fromProvider = (error: MailProviderError) =>
  composeError(error.reason === "protocol" ? "rejected" : error.reason, error.message);

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const sync = yield* MailSync;
  const events = yield* MailEvents;
  const senders = yield* SenderStore;
  const replyLater = yield* ReplyLaterStore;

  const validate = (draft: Draft) => {
    const recipients = [...draft.to, ...draft.cc, ...draft.bcc];
    if (recipients.length === 0) {
      return Effect.fail(composeError("noRecipients", "Add at least one recipient"));
    }
    const invalid = recipients
      .map((recipient) => recipient.address.trim())
      .filter((address) => !isValidEmail(address));
    if (invalid.length > 0) {
      return Effect.fail(
        composeError("invalidAddress", `Invalid address: ${invalid.join(", ")}`, invalid),
      );
    }
    return Effect.void;
  };

  const loadOriginal = (draft: Draft) =>
    Effect.gen(function* () {
      if (draft.replyToMessageId === null) return Option.none();
      const message = yield* store.getMessage(draft.replyToMessageId);
      if (Option.isNone(message)) {
        return yield* composeError("notFound", "The message you are replying to is gone");
      }
      if (message.value.summary.accountId !== draft.accountId) {
        return yield* composeError("notFound", "Replies must be sent from the original account");
      }
      const body = yield* store.getBody(draft.replyToMessageId);
      return Option.some({
        message: message.value,
        references: Option.match(body, { onNone: () => [], onSome: (value) => value.references }),
      });
    });

  const storeSentCopy = (accountId: Draft["accountId"], raw: Uint8Array) =>
    Effect.gen(function* () {
      const sent = yield* store.findMailboxByRole(accountId, "sent");
      if (Option.isNone(sent)) {
        return yield* Effect.logWarning("No Sent folder; skipped saving a copy");
      }
      yield* sync.withConnection(accountId, (connection) =>
        connection.append(sent.value.path, raw, ["seen"]),
      );
    }).pipe(
      Effect.catch((error) => Effect.logWarning("Could not save the sent copy", error.message)),
    );

  const markAnswered = (message: StoredMessage) =>
    Effect.gen(function* () {
      const mailbox = yield* store.getMailbox(message.summary.mailboxId);
      if (Option.isNone(mailbox)) return;
      yield* sync.withConnection(message.summary.accountId, (connection) =>
        connection.setFlags(mailbox.value.path, [message.uid], { add: ["answered"] }),
      );
      yield* store.setLocalFlags(message.summary.id, { answered: true });
      yield* events.publish({
        _tag: "MessagesChanged",
        accountId: message.summary.accountId,
        mailboxIds: [mailbox.value.id],
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not mark the original as answered", error.message),
      ),
    );

  const send = Effect.fn("MailComposer.send")(function* (
    draft: Draft,
    options: { readonly recordContacts?: boolean } = {},
  ) {
    yield* validate(draft);
    const account = yield* store.getAccount(draft.accountId);
    if (Option.isNone(account)) return yield* composeError("notFound", "Account not found");
    const original = yield* loadOriginal(draft);
    const threading = Option.match(original, {
      onNone: () => ({ inReplyTo: null, references: [] as ReadonlyArray<string> }),
      onSome: ({ message, references }) =>
        threadingHeaders({ messageIdHeader: message.messageIdHeader, references }),
    });
    const mime = yield* Effect.tryPromise({
      try: () =>
        buildMime({
          from: { name: account.value.displayName, address: account.value.email },
          to: draft.to,
          cc: draft.cc,
          bcc: draft.bcc,
          subject: draft.subject,
          text: draft.text,
          html: markdownEmailHtml(draft.text),
          inReplyTo: threading.inReplyTo,
          references: threading.references,
        }),
      catch: (cause) => composeError("rejected", `Could not build the message: ${String(cause)}`),
    });
    const receipt = yield* sync
      .withTarget(draft.accountId, ({ adapter, target }) =>
        adapter.send(target, mime.envelope, mime.raw),
      )
      .pipe(Effect.mapError(fromProvider));
    const refused = new Set(receipt.rejected.map((address) => address.toLowerCase()));
    if (options.recordContacts !== false) {
      yield* senders.recordContacted(
        [...draft.to, ...draft.cc, ...draft.bcc]
          .map((recipient) => recipient.address)
          .filter((address) => !refused.has(address.toLowerCase())),
        new Date().toISOString() as IsoDateTime,
      );
    }
    if (!findPreset(account.value.preset).storesSentCopy) {
      yield* storeSentCopy(draft.accountId, mime.raw);
    }
    if (Option.isSome(original)) {
      yield* markAnswered(original.value.message);
      const removed = yield* replyLater.removeForReply(
        draft.accountId,
        conversationHeaders(original.value.message, original.value.references),
      );
      if (removed > 0) yield* events.publish({ _tag: "ReplyLaterChanged" });
    }
    if (draft.followUpDays !== undefined) {
      const sentAt = new Date();
      yield* store.insertFollowUp({
        id: NodeCrypto.randomUUID() as FollowUpId,
        accountId: draft.accountId,
        messageIdHeader: mime.messageIdHeader,
        subject: draft.subject,
        to: [...draft.to, ...draft.cc],
        sentAt: sentAt.toISOString() as IsoDateTime,
        remindAt: new Date(
          sentAt.getTime() + draft.followUpDays * 24 * 60 * 60 * 1000,
        ).toISOString() as IsoDateTime,
      });
      yield* events.publish({ _tag: "FollowUpsChanged" });
    }
    yield* sync.trigger(draft.accountId);
    const result: SendResult = {
      messageIdHeader: mime.messageIdHeader,
      rejected: [...receipt.rejected],
    };
    return result;
  });

  return { send };
});

export class MailComposer extends Context.Service<MailComposer, Effect.Success<typeof make>>()(
  "kinglet/mail/MailComposer",
) {
  static readonly layer = Layer.effect(MailComposer, make);
}
