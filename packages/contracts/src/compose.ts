import * as Schema from "effect/Schema";
import { AccountId, MailboxId, MessageId } from "./ids.ts";
import { FollowUpDays } from "./followUps.ts";
import { Address } from "./mail.ts";

export const ReplyHeaders = Schema.Struct({
  messageIdHeader: Schema.NullOr(Schema.String),
  references: Schema.Array(Schema.String),
});
export type ReplyHeaders = typeof ReplyHeaders.Type;

export const Draft = Schema.Struct({
  accountId: AccountId,
  to: Schema.Array(Address),
  cc: Schema.Array(Address),
  bcc: Schema.Array(Address),
  subject: Schema.String,
  text: Schema.String,
  replyToMessageId: Schema.NullOr(MessageId),
  replyHeaders: Schema.optionalKey(ReplyHeaders),
  followUpDays: Schema.optionalKey(FollowUpDays),
});
export type Draft = typeof Draft.Type;

export const SendResult = Schema.Struct({
  messageIdHeader: Schema.String,
  rejected: Schema.Array(Schema.String),
});
export type SendResult = typeof SendResult.Type;

export class ComposeError extends Schema.TaggedError<ComposeError>()("ComposeError", {
  reason: Schema.Literals([
    "noRecipients",
    "invalidAddress",
    "auth",
    "unreachable",
    "rejected",
    "notFound",
  ]),
  message: Schema.String,
  invalid: Schema.Array(Schema.String),
}) {}

export const MoveTarget = Schema.Union([
  Schema.TaggedStruct("role", { role: Schema.Literals(["archive", "trash", "junk", "inbox"]) }),
  Schema.TaggedStruct("mailbox", { mailboxId: MailboxId }),
]);
export type MoveTarget = typeof MoveTarget.Type;

export const FlagUpdate = Schema.Struct({
  seen: Schema.optional(Schema.Boolean),
  flagged: Schema.optional(Schema.Boolean),
});
export type FlagUpdate = typeof FlagUpdate.Type;

export const MessageIds = Schema.Array(MessageId).check(Schema.isMinLength(1));
