import * as Schema from "effect/Schema";
import { AccountColor } from "./accountColors.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { PendingDelivery, PendingMode, SortingMessage } from "./delivery.ts";
import { SideDestination } from "./destinations.ts";
import { AccountId, DraftId, MailboxId, MessageId } from "./ids.ts";
import { PresetId, ServerEndpoint } from "./mailPresets.ts";
import { OAuthProvider } from "./oauth.ts";
import { UnsubscribeInfo } from "./unsubscribe.ts";

export const ProviderKind = Schema.Literals(["imap"]);
export type ProviderKind = typeof ProviderKind.Type;

export const SyncStatus = Schema.Union([
  Schema.TaggedStruct("idle", { lastSyncedAt: Schema.NullOr(IsoDateTime) }),
  Schema.TaggedStruct("syncing", {}),
  Schema.TaggedStruct("error", {
    message: Schema.String,
    at: IsoDateTime,
    signInRequired: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type SyncStatus = typeof SyncStatus.Type;

export const ImapAccountConfig = Schema.Struct({
  imap: ServerEndpoint,
  smtp: ServerEndpoint,
  username: Schema.String,
});
export type ImapAccountConfig = typeof ImapAccountConfig.Type;

export const AccountAuth = Schema.Union([
  Schema.TaggedStruct("password", {}),
  Schema.TaggedStruct("oauth", { provider: OAuthProvider }),
]);
export type AccountAuth = typeof AccountAuth.Type;

export const Account = Schema.Struct({
  id: AccountId,
  provider: ProviderKind,
  preset: PresetId,
  email: Schema.String,
  displayName: Schema.String,
  signature: Schema.String,
  color: Schema.NullOr(AccountColor),
  config: ImapAccountConfig,
  auth: AccountAuth,
  syncStatus: SyncStatus,
  createdAt: IsoDateTime,
});
export type Account = typeof Account.Type;

export const AddImapAccountInput = Schema.Struct({
  preset: PresetId,
  email: Schema.String.check(Schema.isMinLength(3)),
  displayName: Schema.String,
  username: Schema.String,
  password: Schema.String.check(Schema.isMinLength(1)),
  imap: ServerEndpoint,
  smtp: ServerEndpoint,
});
export type AddImapAccountInput = typeof AddImapAccountInput.Type;

export const MailboxRole = Schema.Literals([
  "inbox",
  "sent",
  "drafts",
  "trash",
  "junk",
  "archive",
  "all",
  "flagged",
  "other",
]);
export type MailboxRole = typeof MailboxRole.Type;

export const Mailbox = Schema.Struct({
  id: MailboxId,
  accountId: AccountId,
  path: Schema.String,
  name: Schema.String,
  role: MailboxRole,
  unread: Schema.Int,
  total: Schema.Int,
});
export type Mailbox = typeof Mailbox.Type;

export const Address = Schema.Struct({
  name: Schema.String,
  address: Schema.String,
});
export type Address = typeof Address.Type;

export const MessageFlags = Schema.Struct({
  seen: Schema.Boolean,
  flagged: Schema.Boolean,
  answered: Schema.Boolean,
  draft: Schema.Boolean,
});
export type MessageFlags = typeof MessageFlags.Type;

export const MessageSummary = Schema.Struct({
  id: MessageId,
  accountId: AccountId,
  mailboxId: MailboxId,
  subject: Schema.String,
  from: Schema.Array(Address),
  to: Schema.Array(Address),
  cc: Schema.Array(Address),
  date: IsoDateTime,
  flags: MessageFlags,
  hasAttachments: Schema.Boolean,
  snippet: Schema.String,
  size: Schema.Int,
});
export type MessageSummary = typeof MessageSummary.Type;

export const AttachmentInfo = Schema.Struct({
  filename: Schema.String,
  contentType: Schema.String,
  size: Schema.Int,
  contentId: Schema.NullOr(Schema.String),
  inline: Schema.Boolean,
});
export type AttachmentInfo = typeof AttachmentInfo.Type;

export const MessageDetail = Schema.Struct({
  summary: MessageSummary,
  messageIdHeader: Schema.NullOr(Schema.String),
  inReplyTo: Schema.NullOr(Schema.String),
  references: Schema.Array(Schema.String),
  replyTo: Schema.Array(Address),
  text: Schema.NullOr(Schema.String),
  html: Schema.NullOr(Schema.String),
  attachments: Schema.Array(AttachmentInfo),
  unsubscribe: Schema.NullOr(UnsubscribeInfo),
});
export type MessageDetail = typeof MessageDetail.Type;

export const MessageListScope = Schema.Union([
  Schema.TaggedStruct("mailbox", { mailboxId: MailboxId }),
  Schema.TaggedStruct("allInboxes", {}),
  Schema.TaggedStruct("snoozed", {}),
  Schema.TaggedStruct("destination", { destination: SideDestination }),
  Schema.TaggedStruct("sender", { address: Schema.String }),
  Schema.TaggedStruct("replyLater", {}),
  Schema.TaggedStruct("search", {
    query: Schema.String,
    accountId: Schema.NullOr(AccountId),
    mailboxId: Schema.NullOr(MailboxId),
    unread: Schema.Boolean,
    attachments: Schema.Boolean,
  }),
]);
export type MessageListScope = typeof MessageListScope.Type;

export type SearchScope = Extract<MessageListScope, { readonly _tag: "search" }>;

export const SERVER_SEARCH_MIN_LENGTH = 2;

export const searchWords = (query: string) =>
  query
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);

export const canSearchServer = (query: string) =>
  searchWords(query).join(" ").length >= SERVER_SEARCH_MIN_LENGTH;

export const ServerSearchFailure = Schema.Struct({
  accountId: AccountId,
  email: Schema.String,
  message: Schema.String,
});
export type ServerSearchFailure = typeof ServerSearchFailure.Type;

export const ServerSearchState = Schema.Struct({
  status: Schema.Literals(["none", "running", "done"]),
  hasMore: Schema.Boolean,
  failed: Schema.Array(ServerSearchFailure),
});
export type ServerSearchState = typeof ServerSearchState.Type;

export const MessageListInput = Schema.Struct({
  scope: MessageListScope,
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
  pending: Schema.optionalKey(PendingMode),
});
export type MessageListInput = typeof MessageListInput.Type;

export const MessageListResult = Schema.Struct({
  messages: Schema.Array(MessageSummary),
  hasMoreLocal: Schema.Boolean,
  hasMoreRemote: Schema.Boolean,
  search: Schema.optionalKey(ServerSearchState),
  pending: Schema.optionalKey(PendingDelivery),
  sorting: Schema.optionalKey(Schema.Array(SortingMessage)),
});
export type MessageListResult = typeof MessageListResult.Type;

export const MailEvent = Schema.Union([
  Schema.TaggedStruct("AccountsChanged", {}),
  Schema.TaggedStruct("MailboxesChanged", { accountId: AccountId }),
  Schema.TaggedStruct("MessagesChanged", {
    accountId: AccountId,
    mailboxIds: Schema.Array(MailboxId),
  }),
  Schema.TaggedStruct("TriageChanged", {}),
  Schema.TaggedStruct("FollowUpsChanged", {}),
  Schema.TaggedStruct("ScreenerChanged", {}),
  Schema.TaggedStruct("SendersChanged", {}),
  Schema.TaggedStruct("ReplyLaterChanged", {}),
  Schema.TaggedStruct("WatchedChanged", {}),
  Schema.TaggedStruct("SearchChanged", {}),
  Schema.TaggedStruct("DeliveryChanged", { accountId: AccountId }),
  Schema.TaggedStruct("DraftsChanged", { id: DraftId, version: Schema.NullOr(Schema.Int) }),
]);
export type MailEvent = typeof MailEvent.Type;

export class AccountError extends Schema.TaggedError<AccountError>()("AccountError", {
  reason: Schema.Literals([
    "unreachable",
    "auth",
    "protocol",
    "duplicate",
    "notFound",
    "notConfigured",
    "signIn",
    "invalid",
  ]),
  message: Schema.String,
}) {}

export class MailError extends Schema.TaggedError<MailError>()("MailError", {
  reason: Schema.Literals(["unreachable", "auth", "protocol", "notFound"]),
  message: Schema.String,
}) {}
