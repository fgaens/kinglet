import * as Schema from "effect/Schema";

export const AccountId = Schema.String.pipe(Schema.brand("AccountId"));
export type AccountId = typeof AccountId.Type;

export const MailboxId = Schema.String.pipe(Schema.brand("MailboxId"));
export type MailboxId = typeof MailboxId.Type;

export const MessageId = Schema.String.pipe(Schema.brand("MessageId"));
export type MessageId = typeof MessageId.Type;

export const ThreadId = Schema.String.pipe(Schema.brand("ThreadId"));
export type ThreadId = typeof ThreadId.Type;

export const ThreadItemId = Schema.String.pipe(Schema.brand("ThreadItemId"));
export type ThreadItemId = typeof ThreadItemId.Type;

export const DraftId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("DraftId"));
export type DraftId = typeof DraftId.Type;
