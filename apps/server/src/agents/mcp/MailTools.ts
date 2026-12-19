import {
  AccountId,
  bodyAsText,
  FollowUpDays,
  FollowUpId,
  formatAddressInput,
  IsoDateTime,
  MailboxId,
  MessageId,
  parseAddressList,
  DESTINATION_LABELS,
  SENDER_CATEGORY_LABELS,
  SenderDestination,
  SenderNotify,
  SENDER_NOTIFY_LABELS,
  withSignature,
  ReplyLaterId,
  isMessageScope,
  normalizeSender,
  ruleCovers,
  type AccessLevel,
  type Account,
  type Address,
  type AgentQuestion,
  type MessageSummary,
  type MoveTarget,
  type RuleScope,
  type ThreadId,
} from "@kinglet/contracts";
import { Context, Effect, Option, Schema } from "effect";
import { Tool, Toolkit } from "effect/ai";
import { MailActions } from "../../mail/MailActions.ts";
import { MailComposer } from "../../mail/MailComposer.ts";
import { MailDestinations } from "../../mail/MailDestinations.ts";
import { MailFollowUps } from "../../mail/MailFollowUps.ts";
import { MailScreener } from "../../mail/MailScreener.ts";
import {
  MailStore,
  type SearchPosition,
  type StoredMailbox,
  type StoredMessage,
} from "../../mail/MailStore.ts";
import { MailArrivals, type MovedMessage } from "../../mail/MailArrivals.ts";
import { MailSync } from "../../mail/MailSync.ts";
import { MailUnsubscribe } from "../../mail/MailUnsubscribe.ts";
import { ReplyLater } from "../../mail/ReplyLater.ts";
import type { AccessGrant } from "../AccessTokens.ts";
import type { RunGrant } from "../AgentMcp.ts";
import type { ApprovalRequest } from "../AgentProvider.ts";
import { AgentThreads } from "../AgentThreads.ts";

export type McpCallerShape =
  | { readonly _tag: "thread"; readonly threadId: ThreadId }
  | ({ readonly _tag: "external" } & AccessGrant)
  | ({ readonly _tag: "rule"; readonly threadId: ThreadId } & RunGrant);

export class McpCaller extends Context.Service<McpCaller, McpCallerShape>()(
  "kinglet/agents/McpCaller",
) {}

export const READ_ONLY_REFUSAL =
  "This access token is read-only. Create a Triage token in Kinglet's settings to organise mail.";
export const CLEANUP_REFUSAL =
  "Moving mail to Trash and unsubscribing need the Clean up level. Create a Clean up token in Kinglet's settings, or archive the mail instead.";
export const NO_PERMANENT_DELETE_REFUSAL =
  "External agents cannot delete mail permanently, and some of these messages are already in Trash. Nothing was changed.";
export const NO_SEND_REFUSAL = "External agents cannot send mail. Send it from Kinglet.";
export const NEEDS_EMAIL_REFUSAL =
  "This sender needs an unsubscribe email, and external agents cannot send mail. Unsubscribe from the message in Kinglet.";
export const NO_ASK_REFUSAL =
  "External agents cannot ask questions in Kinglet. Ask the user in your own conversation.";

export const RULE_READ_ONLY_REFUSAL =
  "This rule is Read only, so it cannot change mail. Report what should change; the user can raise the rule's level in Kinglet's settings.";
export const RULE_CLEANUP_REFUSAL =
  "Moving mail to Trash and unsubscribing need the Clean up level, and this rule has a lower level. Archive the mail instead, or report it; the user can raise the rule's level in Kinglet's settings.";
export const RULE_NO_PERMANENT_DELETE_REFUSAL =
  "Rules cannot delete mail permanently, and some of these messages are already in Trash. Nothing was changed.";
export const RULE_NO_SEND_REFUSAL =
  "Rules never send mail. Leave mail the user should answer in Reply Later (add_to_reply_later), and put requests that wait for an answer in Waiting (add_to_waiting); the user sends mail from Kinglet.";
export const RULE_NEEDS_EMAIL_REFUSAL =
  "This sender needs an unsubscribe email, and rules never send mail. Mention the sender in your report so the user can unsubscribe in Kinglet.";
export const RULE_NO_ASK_REFUSAL =
  "Nobody is there to answer during a rule run. Skip mail the rule does not clearly apply to and mention it in your report.";
export const OUT_OF_RUN_REFUSAL =
  "Some of these messages are not part of this run: a run only changes mail in its folders dated on or after its start date. Nothing was changed.";
export const OUT_OF_NEW_MAIL_RUN_REFUSAL =
  "Some of these messages are not part of this run: a run on new mail only changes the messages it was started for. Nothing was changed.";
export const OUT_OF_RUN_SENDER_REFUSAL =
  "This run holds no mail from this sender, so it cannot change how Kinglet handles them. Nothing was changed.";
export const OUT_OF_RUN_REPLY_LATER_REFUSAL =
  "The message of this Reply Later entry is not part of this run, and removing the entry would also discard its draft. Nothing was changed.";
export const OUT_OF_RUN_WAITING_REFUSAL =
  "This message in Waiting belongs to an account this rule does not cover. Nothing was changed.";

export type AccessHolder = "token" | "rule";

export interface UserNeed {
  readonly user: Readonly<Record<AccessHolder, string>>;
}

export type AccessNeed = AccessLevel | UserNeed;

export const SEND_NEED: UserNeed = { user: { token: NO_SEND_REFUSAL, rule: RULE_NO_SEND_REFUSAL } };
export const PERMANENT_DELETE_NEED: UserNeed = {
  user: { token: NO_PERMANENT_DELETE_REFUSAL, rule: RULE_NO_PERMANENT_DELETE_REFUSAL },
};
export const EMAIL_UNSUBSCRIBE_NEED: UserNeed = {
  user: { token: NEEDS_EMAIL_REFUSAL, rule: RULE_NEEDS_EMAIL_REFUSAL },
};

const LEVEL_RANK: Record<AccessLevel, number> = { read: 0, triage: 1, cleanup: 2 };

const LEVEL_REFUSALS: Record<AccessHolder, { readonly triage: string; readonly cleanup: string }> =
  {
    token: { triage: READ_ONLY_REFUSAL, cleanup: CLEANUP_REFUSAL },
    rule: { triage: RULE_READ_ONLY_REFUSAL, cleanup: RULE_CLEANUP_REFUSAL },
  };

export const accessRefusal = (
  level: AccessLevel,
  needs: AccessNeed,
  holder: AccessHolder = "token",
) => {
  if (typeof needs !== "string") return needs.user[holder];
  if (LEVEL_RANK[level] >= LEVEL_RANK[needs]) return null;
  return needs === "cleanup" ? LEVEL_REFUSALS[holder].cleanup : LEVEL_REFUSALS[holder].triage;
};

export const inRun = (
  scope: RuleScope,
  summary: Pick<MessageSummary, "id" | "mailboxId" | "date">,
) =>
  isMessageScope(scope)
    ? scope.messageIds.includes(summary.id)
    : scope.mailboxIds.includes(summary.mailboxId) &&
      Date.parse(summary.date) >= Date.parse(scope.since);

const ToolFailure = Schema.Struct({ error: Schema.String });

const MAX_BODY_CHARS = 20_000;

const FOLDER_SYNC_LIMIT = "30 seconds";

const AccountInfo = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  displayName: Schema.String,
  preset: Schema.String,
});

const FolderInfo = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  name: Schema.String,
  path: Schema.String,
  role: Schema.String,
  unread: Schema.Number,
  total: Schema.Number,
});

const MessageInfo = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  folderId: Schema.String,
  from: Schema.String,
  to: Schema.String,
  subject: Schema.String,
  date: Schema.String,
  unread: Schema.Boolean,
  flagged: Schema.Boolean,
  snippet: Schema.String,
});

const MessageContent = Schema.Struct({
  ...MessageInfo.fields,
  cc: Schema.String,
  replyTo: Schema.String,
  attachments: Schema.Array(Schema.String),
  text: Schema.String,
  truncated: Schema.Boolean,
});

const Limit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }));
const DateTime = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      !Number.isNaN(Date.parse(value)) ||
      "Expected a date with a time, such as 2026-01-01T00:00:00Z",
  ),
);
const Ids = Schema.Array(MessageId).check(Schema.isMinLength(1), Schema.isMaxLength(100));

const ListAccounts = Tool.make("list_accounts", {
  description: "List the mail accounts configured in Kinglet.",
  success: Schema.Struct({ accounts: Schema.Array(AccountInfo) }),
  failure: ToolFailure,
})
  .annotate(Tool.Title, "List accounts")
  .annotate(Tool.Readonly, true);

const ListFolders = Tool.make("list_folders", {
  description:
    "List mail folders with their role (inbox, sent, archive, trash, ...) and unread counts.",
  parameters: Schema.Struct({ accountId: Schema.optional(AccountId) }),
  success: Schema.Struct({ folders: Schema.Array(FolderInfo) }),
  failure: ToolFailure,
})
  .annotate(Tool.Title, "List folders")
  .annotate(Tool.Readonly, true);

const SearchMessages = Tool.make("search_messages", {
  description:
    "Search the user's mail, newest first. Every word of the query must appear in the subject, sender, recipients or text; the text is only known for messages Kinglet has downloaded, such as the newest 50 of a synced folder and messages that were opened or read. Without a query it lists the newest messages. since and until (dates with a time, such as 2026-01-01T00:00:00Z) limit the results to messages dated from since up to and including until. When more messages match than the limit, next holds a cursor: search again with the same values and cursor set to next to get the messages that follow, none of them twice; next is null on the last page. A folder Kinglet does not sync yet, such as Sent, is synced first; that covers its newest 500 messages.",
  parameters: Schema.Struct({
    query: Schema.optional(Schema.String),
    accountId: Schema.optional(AccountId),
    folderId: Schema.optional(MailboxId),
    unreadOnly: Schema.optional(Schema.Boolean),
    since: Schema.optional(DateTime),
    until: Schema.optional(DateTime),
    cursor: Schema.optional(Schema.String),
    limit: Schema.optional(Limit),
  }),
  success: Schema.Struct({
    messages: Schema.Array(MessageInfo),
    next: Schema.NullOr(Schema.String),
  }),
  failure: ToolFailure,
})
  .annotate(Tool.Title, "Search messages")
  .annotate(Tool.Readonly, true);

const ReadMessage = Tool.make("read_message", {
  description: "Read the headers and plain text of one message. Reading does not mark it as read.",
  parameters: Schema.Struct({ messageId: MessageId }),
  success: MessageContent,
  failure: ToolFailure,
})
  .annotate(Tool.Title, "Read message")
  .annotate(Tool.Readonly, true);

const MarkMessages = Tool.make("mark_messages", {
  description: "Mark messages as read or unread, and flag or unflag them. Asks the user first.",
  parameters: Schema.Struct({
    messageIds: Ids,
    read: Schema.optional(Schema.Boolean),
    flagged: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({ updated: Schema.Number }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Mark messages")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const MoveMessages = Tool.make("move_messages", {
  description:
    "Move messages to the account's archive, trash, junk or inbox folder (destination), or to a specific folder (folderId). Asks the user first.",
  parameters: Schema.Struct({
    messageIds: Ids,
    destination: Schema.optional(Schema.Literals(["archive", "trash", "junk", "inbox"])),
    folderId: Schema.optional(MailboxId),
  }),
  success: Schema.Struct({ moved: Schema.Number }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Move messages")
  .annotate(Tool.Destructive, false);

const DeleteMessages = Tool.make("delete_messages", {
  description:
    "Delete messages: moves them to the trash, or removes them for good when they already are in the trash. Asks the user first.",
  parameters: Schema.Struct({ messageIds: Ids }),
  success: Schema.Struct({ deleted: Schema.Number }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Delete messages")
  .annotate(Tool.Destructive, true);

const SendEmail = Tool.make("send_email", {
  description:
    "Send an email. The text is Markdown: it is sent as written for plain-text readers and rendered to HTML. Recipients are comma separated, e.g. `Jane Doe <jane@example.com>, bob@example.com`. Pass replyToMessageId to answer a message in its thread. Pass followUpDays (1 to 30) to put the sent message in Waiting and remind the user when nobody replies within that many days. The account's signature is added for you; do not write one. Asks the user first.",
  parameters: Schema.Struct({
    to: Schema.String,
    cc: Schema.optional(Schema.String),
    bcc: Schema.optional(Schema.String),
    subject: Schema.String,
    text: Schema.String,
    accountId: Schema.optional(AccountId),
    replyToMessageId: Schema.optional(MessageId),
    followUpDays: Schema.optional(FollowUpDays),
  }),
  success: Schema.Struct({
    sent: Schema.Boolean,
    messageIdHeader: Schema.String,
    refusedRecipients: Schema.Array(Schema.String),
  }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Send email")
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const UnsubscribeMessage = Tool.make("unsubscribe", {
  description:
    "Unsubscribe from the mailing list that sent a message, through its List-Unsubscribe header, like the Unsubscribe action in Kinglet's reader. Some senders take a one-click request; others need an email from the user's account. When the user already asked to unsubscribe from this sender it returns that earlier time and sends nothing (alreadyRequested). Asks the user first.",
  parameters: Schema.Struct({ messageId: MessageId }),
  success: Schema.Struct({
    method: Schema.Literals(["oneClick", "mail"]),
    requestedAt: Schema.String,
    alreadyRequested: Schema.Boolean,
  }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Unsubscribe")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true);

const PendingSender = Schema.Struct({
  address: Schema.String,
  name: Schema.String,
  messageCount: Schema.Number,
  subjects: Schema.Array(Schema.String),
  suggestion: Schema.NullOr(Schema.String),
});

const ListPendingSenders = Tool.make("list_pending_senders", {
  description:
    "List the first-time senders waiting in the Screener, with their message count, recent subjects and the suggested category if any. Their mail is hidden from the inbox until the user allows them.",
  success: Schema.Struct({ senders: Schema.Array(PendingSender) }),
  failure: ToolFailure,
})
  .annotate(Tool.Title, "List pending senders")
  .annotate(Tool.Readonly, true);

const ScreenSender = Tool.make("screen_sender", {
  description:
    "Allow or deny a sender in the Screener. Allowed senders' mail shows in the inbox; denied senders' mail stays hidden and is never deleted. Asks the user first.",
  parameters: Schema.Struct({
    address: Schema.String.check(Schema.isMinLength(3)),
    decision: Schema.Literals(["allow", "deny"]),
  }),
  success: Schema.Struct({ address: Schema.String, decision: Schema.String }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Screen sender")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const SenderEntry = Schema.Struct({
  address: Schema.String,
  name: Schema.String,
  destination: SenderDestination,
  notify: SenderNotify,
  decision: Schema.NullOr(Schema.String),
  messageCount: Schema.Number,
  unread: Schema.Number,
});

const ListSenders = Tool.make("list_senders", {
  description:
    "List senders with their destination (imbox: people and what needs attention, feed: newsletters and updates, paperTrail: receipts and notifications), notification preference (default, always, never), Screener decision and inbox message count, newest first. Filter by destination or by text in the name or address.",
  parameters: Schema.Struct({
    destination: Schema.optional(SenderDestination),
    query: Schema.optional(Schema.String),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  }),
  success: Schema.Struct({ senders: Schema.Array(SenderEntry), total: Schema.Number }),
  failure: ToolFailure,
})
  .annotate(Tool.Title, "List senders")
  .annotate(Tool.Readonly, true);

const SetSenderDestination = Tool.make("set_sender_destination", {
  description:
    "Move a sender to the Inbox, The Feed or Paper Trail. Applies to all their past and future mail; nothing is moved on the mail server. Asks the user first.",
  parameters: Schema.Struct({
    address: Schema.String.check(Schema.isMinLength(3)),
    destination: SenderDestination,
  }),
  success: Schema.Struct({ address: Schema.String, destination: SenderDestination }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Set sender destination")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const SetSenderNotifications = Tool.make("set_sender_notifications", {
  description:
    "Choose whether the user gets a desktop notification for new mail from a sender: always (even from The Feed or Paper Trail), never, or default (follow the user's new-mail policy). Asks the user first.",
  parameters: Schema.Struct({
    address: Schema.String.check(Schema.isMinLength(3)),
    notify: SenderNotify,
  }),
  success: Schema.Struct({ address: Schema.String, notify: SenderNotify }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Set sender notifications")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const ReplyLaterInfo = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  subject: Schema.String,
  from: Schema.String,
  addedAt: Schema.String,
  messageId: Schema.String,
  date: Schema.String,
  snoozedUntil: Schema.NullOr(Schema.String),
  draft: Schema.NullOr(Schema.String),
});

const ListReplyLater = Tool.make("list_reply_later", {
  description:
    "List the Reply later pile: conversations the user wants to answer, oldest added first, with the message to reply to (messageId), when it was added, its snooze time if snoozed and the state of an AI draft (pending, ready or failed).",
  success: Schema.Struct({ entries: Schema.Array(ReplyLaterInfo) }),
  failure: ToolFailure,
})
  .annotate(Tool.Title, "List Reply later")
  .annotate(Tool.Readonly, true);

const AddToReplyLater = Tool.make("add_to_reply_later", {
  description:
    "Add the conversation of a message to the user's Reply later pile. Nothing changes on the mail server. Asks the user first.",
  parameters: Schema.Struct({ messageId: MessageId }),
  success: Schema.Struct({ id: Schema.String }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Add to Reply later")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const RemoveFromReplyLater = Tool.make("remove_from_reply_later", {
  description:
    "Remove a conversation from the Reply later pile by its entry id from list_reply_later. Its mail is not changed. Asks the user first.",
  parameters: Schema.Struct({ id: ReplyLaterId }),
  success: Schema.Struct({ removed: Schema.Boolean }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Remove from Reply later")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const WaitingInfo = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  subject: Schema.String,
  to: Schema.String,
  sentAt: Schema.String,
  remindAt: Schema.String,
  due: Schema.Boolean,
  messageId: Schema.NullOr(Schema.String),
});

const ListWaiting = Tool.make("list_waiting", {
  description:
    "List Waiting: sent mail the user expects a reply to, soonest reminder first, with the recipients, when it was sent, when the user is reminded, whether that reminder is due and the id of the sent message (messageId) when Kinglet has it. A reply that refers to the message removes it from Waiting.",
  success: Schema.Struct({ entries: Schema.Array(WaitingInfo) }),
  failure: ToolFailure,
})
  .annotate(Tool.Title, "List Waiting")
  .annotate(Tool.Readonly, true);

const AddToWaiting = Tool.make("add_to_waiting", {
  description:
    "Put a sent message in Waiting and remind the user when nobody replies within days (1 to 30). Works for mail sent from other apps too: find it with search_messages in the Sent folder. Only replies that arrive after it is added count; lastReplyAt is the date of the newest reply already received, if any, so read that reply before you decide. Adding a message that is already waiting moves its reminder. Asks the user first.",
  parameters: Schema.Struct({ messageId: MessageId, days: FollowUpDays }),
  success: Schema.Struct({ id: Schema.String, lastReplyAt: Schema.NullOr(Schema.String) }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Add to Waiting")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const RemoveFromWaiting = Tool.make("remove_from_waiting", {
  description:
    "Remove a message from Waiting by its entry id from list_waiting, for example when it was answered in a mail that does not refer to it. Its mail is not changed. Asks the user first.",
  parameters: Schema.Struct({ id: FollowUpId }),
  success: Schema.Struct({ removed: Schema.Boolean }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Remove from Waiting")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const AskOption = Schema.Struct({
  label: Schema.String.check(Schema.isMinLength(1)),
  description: Schema.String,
});

const AskQuestion = Schema.Struct({
  question: Schema.String.check(Schema.isMinLength(1)),
  header: Schema.String.check(Schema.isMinLength(1)),
  options: Schema.Array(AskOption).check(Schema.isMinLength(2), Schema.isMaxLength(4)),
  multiSelect: Schema.optional(Schema.Boolean),
});

const AskUser = Tool.make("ask_user", {
  description:
    "Ask the user one to four multiple-choice questions and wait for the answers. Use it when you need the user to choose between concrete options before you can continue, instead of asking in prose. Give each question a short header (at most 12 characters) and two to four options; the user can also type another answer. Set multiSelect when several options may apply.",
  parameters: Schema.Struct({
    questions: Schema.Array(AskQuestion).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  }),
  success: Schema.Struct({
    answers: Schema.Array(Schema.Struct({ question: Schema.String, answer: Schema.String })),
  }),
  failure: ToolFailure,
  dependencies: [McpCaller],
})
  .annotate(Tool.Title, "Ask the user")
  .annotate(Tool.Readonly, true);

export const MailToolkit = Toolkit.make(
  ListAccounts,
  ListFolders,
  SearchMessages,
  ReadMessage,
  MarkMessages,
  MoveMessages,
  DeleteMessages,
  SendEmail,
  UnsubscribeMessage,
  ListPendingSenders,
  ScreenSender,
  ListSenders,
  SetSenderDestination,
  SetSenderNotifications,
  ListReplyLater,
  AddToReplyLater,
  RemoveFromReplyLater,
  ListWaiting,
  AddToWaiting,
  RemoveFromWaiting,
  AskUser,
);

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) : text).trim();

export const toAgentQuestions = (
  input: ReadonlyArray<typeof AskQuestion.Type>,
): ReadonlyArray<AgentQuestion> =>
  input.map((entry) => ({
    question: clip(entry.question, 500),
    header: clip(entry.header, 12),
    options: entry.options.map((option) => ({
      label: clip(option.label, 80),
      description: clip(option.description, 300),
    })),
    multiSelect: entry.multiSelect ?? false,
  }));

const failure = (error: { readonly message: string }) => ({ error: error.message });

const isoDate = (value: string | undefined) =>
  value === undefined ? undefined : (new Date(value).toISOString() as IsoDateTime);

const fail = (message: string) => Effect.fail({ error: message });

const SearchCursor = Schema.fromJsonString(Schema.Tuple([IsoDateTime, Schema.Int, MessageId]));

const cursorOf = (message: StoredMessage) =>
  Buffer.from(
    JSON.stringify([message.summary.date, message.uid, message.summary.id]),
    "utf8",
  ).toString("base64url");

const positionOf = (cursor: string): SearchPosition | null =>
  Option.match(
    Schema.decodeUnknownOption(SearchCursor)(Buffer.from(cursor, "base64url").toString("utf8")),
    { onNone: () => null, onSome: ([date, uid, id]) => ({ date, uid, id }) },
  );

const accountInfo = (account: Account) => ({
  id: account.id,
  email: account.email,
  displayName: account.displayName,
  preset: account.preset,
});

const folderInfo = (mailbox: StoredMailbox) => ({
  id: mailbox.id,
  accountId: mailbox.accountId,
  name: mailbox.name,
  path: mailbox.path,
  role: mailbox.role,
  unread: mailbox.unread,
  total: mailbox.total,
});

const messageInfo = (message: { readonly summary: MessageSummary }) => ({
  id: message.summary.id,
  accountId: message.summary.accountId,
  folderId: message.summary.mailboxId,
  from: formatAddressInput(message.summary.from),
  to: formatAddressInput(message.summary.to),
  subject: message.summary.subject,
  date: message.summary.date,
  unread: !message.summary.flags.seen,
  flagged: message.summary.flags.flagged,
  snippet: message.summary.snippet,
});

const describe = (messages: ReadonlyArray<StoredMessage>) =>
  messages
    .slice(0, 10)
    .map(
      (message) =>
        `• "${message.summary.subject || "(no subject)"}" from ${formatAddressInput(message.summary.from) || "unknown sender"}`,
    )
    .concat(messages.length > 10 ? [`• and ${messages.length - 10} more`] : [])
    .join("\n");

const count = (n: number) => (n === 1 ? "1 message" : `${n} messages`);

const reminder = (days: number) =>
  `Reminder: in ${days === 1 ? "1 day" : `${days} days`} without a reply`;

const waitingLine = (subject: string, to: ReadonlyArray<Address>) =>
  `• "${subject || "(no subject)"}" to ${formatAddressInput(to) || "no recipients"}`;

export const withinSyncLimit = <R>(syncing: Effect.Effect<void, { readonly message: string }, R>) =>
  syncing.pipe(
    Effect.mapError((error) => ({ error: `The folder could not be synced: ${error.message}` })),
    Effect.timeoutOrElse({
      duration: FOLDER_SYNC_LIMIT,
      orElse: () =>
        fail("The folder could not be synced within 30 seconds. Try again in a moment."),
    }),
  );

const addresses = (field: string, input: string | undefined) => {
  const parsed = parseAddressList(input ?? "");
  return parsed.invalid.length > 0
    ? fail(`Invalid address in ${field}: ${parsed.invalid.join(", ")}`)
    : Effect.succeed<ReadonlyArray<Address>>(parsed.addresses);
};

export const MailToolHandlers = MailToolkit.toLayer(
  Effect.gen(function* () {
    const store = yield* MailStore;
    const sync = yield* MailSync;
    const actions = yield* MailActions;
    const composer = yield* MailComposer;
    const threads = yield* AgentThreads;
    const screener = yield* MailScreener;
    const destinations = yield* MailDestinations;
    const replyLater = yield* ReplyLater;
    const followUps = yield* MailFollowUps;
    const unsubscriber = yield* MailUnsubscribe;
    const arrivals = yield* MailArrivals;

    const movedByRun = (moved: ReadonlyArray<MovedMessage>) =>
      Effect.gen(function* () {
        const caller = yield* McpCaller;
        if (caller._tag !== "rule" || caller.jobId === null) return;
        yield* arrivals.markMovedByJob(caller.jobId, moved);
      });

    const movedOf = (messages: ReadonlyArray<StoredMessage>) =>
      messages.map((message): MovedMessage => ({
        id: message.summary.id,
        mailboxId: message.summary.mailboxId,
        messageIdHeader: message.messageIdHeader,
      }));

    const permitted = (needs: AccessNeed) =>
      Effect.gen(function* () {
        const caller = yield* McpCaller;
        if (caller._tag !== "thread") {
          const refusal = accessRefusal(
            caller.level,
            needs,
            caller._tag === "rule" ? "rule" : "token",
          );
          if (refusal !== null) return yield* fail(refusal);
        }
        return caller;
      });

    const approved = (request: ApprovalRequest, needs: AccessNeed) =>
      Effect.gen(function* () {
        const caller = yield* permitted(needs);
        if (caller._tag !== "thread") return;
        const decision = yield* threads
          .approve(caller.threadId, request)
          .pipe(Effect.mapError(failure));
        if (decision !== "approve") return yield* fail("The user declined this action");
      });

    const toTrash = (target: MoveTarget) =>
      target._tag === "role"
        ? Effect.succeed(target.role === "trash")
        : Effect.gen(function* () {
            const mailbox = yield* store.getMailbox(target.mailboxId);
            if (Option.isNone(mailbox)) return false;
            if (mailbox.value.role === "trash") return true;
            const trash = yield* store.findMailboxByRole(mailbox.value.accountId, "trash");
            return Option.match(trash, {
              onNone: () => false,
              onSome: (folder) =>
                mailbox.value.path.startsWith(`${folder.path}${folder.delimiter}`),
            });
          });

    const anyInTrash = (messages: ReadonlyArray<StoredMessage>) =>
      Effect.gen(function* () {
        const mailboxIds = new Set(messages.map((message) => message.summary.mailboxId));
        const mailboxes = yield* Effect.forEach(mailboxIds, (id) => store.getMailbox(id));
        return mailboxes.some((mailbox) =>
          Option.match(mailbox, { onNone: () => false, onSome: (m) => m.role === "trash" }),
        );
      });

    const withinRun = (messages: ReadonlyArray<StoredMessage>) =>
      Effect.gen(function* () {
        const caller = yield* McpCaller;
        if (caller._tag !== "rule") return;
        if (!messages.every((message) => inRun(caller.scope, message.summary)))
          return yield* fail(
            isMessageScope(caller.scope) ? OUT_OF_NEW_MAIL_RUN_REFUSAL : OUT_OF_RUN_REFUSAL,
          );
      });

    const senderWithinRun = (address: string) =>
      Effect.gen(function* () {
        const caller = yield* McpCaller;
        if (caller._tag !== "rule" || caller.senders.has(address)) return;
        const { scope } = caller;
        const holds =
          !isMessageScope(scope) &&
          (yield* store.senderHasMailIn(
            address,
            scope.mailboxIds,
            new Date(scope.since).toISOString(),
          ));
        if (!holds) return yield* fail(OUT_OF_RUN_SENDER_REFUSAL);
      });

    const replyLaterWithinRun = (messageId: MessageId) =>
      Effect.gen(function* () {
        const caller = yield* McpCaller;
        if (caller._tag !== "rule") return;
        const message = yield* store.getMessage(messageId);
        if (Option.isNone(message) || !inRun(caller.scope, message.value.summary))
          return yield* fail(OUT_OF_RUN_REPLY_LATER_REFUSAL);
      });

    const waitingWithinRun = (accountId: AccountId) =>
      Effect.gen(function* () {
        const caller = yield* McpCaller;
        if (caller._tag !== "rule") return;
        if (!ruleCovers(caller, accountId)) return yield* fail(OUT_OF_RUN_WAITING_REFUSAL);
      });

    const existing = (ids: ReadonlyArray<MessageId>) =>
      Effect.gen(function* () {
        const messages = yield* store.getMessages(ids);
        if (messages.length === 0) return yield* fail("None of these messages exist");
        return messages;
      });

    const folderName = (target: MoveTarget) =>
      target._tag === "role"
        ? Effect.succeed(target.role)
        : store
            .getMailbox(target.mailboxId)
            .pipe(
              Effect.map((mailbox) =>
                Option.match(mailbox, { onNone: () => "another folder", onSome: (m) => m.name }),
              ),
            );

    const senderAccount = (input: {
      readonly accountId?: AccountId | undefined;
      readonly replyToMessageId?: MessageId | undefined;
    }) =>
      Effect.gen(function* () {
        if (input.replyToMessageId !== undefined) {
          const original = yield* store.getMessage(input.replyToMessageId);
          if (Option.isNone(original)) return yield* fail("The message to reply to does not exist");
          if (input.accountId === undefined || input.accountId === original.value.summary.accountId)
            return original.value.summary.accountId;
          return yield* fail("Replies are sent from the account that received the message");
        }
        const accounts = yield* store.listAccounts;
        if (input.accountId !== undefined) {
          if (!accounts.some((account) => account.id === input.accountId))
            return yield* fail("This account does not exist");
          return input.accountId;
        }
        const [only, ...others] = accounts;
        if (only === undefined) return yield* fail("No mail account is configured");
        if (others.length > 0) return yield* fail("Several accounts exist; pass accountId");
        return only.id;
      });

    return MailToolkit.of({
      list_accounts: () =>
        store.listAccounts.pipe(
          Effect.map((accounts) => ({ accounts: accounts.map(accountInfo) })),
        ),
      list_folders: ({ accountId }) =>
        store
          .listMailboxes(accountId)
          .pipe(Effect.map((mailboxes) => ({ folders: mailboxes.map(folderInfo) }))),
      search_messages: (input) =>
        Effect.gen(function* () {
          if (input.folderId !== undefined) {
            const folder = yield* store.getMailbox(input.folderId);
            if (Option.isNone(folder)) return yield* fail("Folder not found");
            if (input.accountId !== undefined && folder.value.accountId !== input.accountId)
              return yield* fail("This folder belongs to another account");
            yield* withinSyncLimit(sync.syncFolder(input.folderId));
          }
          const after = input.cursor === undefined ? undefined : positionOf(input.cursor);
          if (after === null)
            return yield* fail(
              "This cursor is not valid. Pass the next value of a previous search.",
            );
          const limit = input.limit ?? 20;
          const found = yield* store.searchMessages({
            query: input.query,
            accountId: input.accountId,
            mailboxId: input.folderId,
            unreadOnly: input.unreadOnly,
            since: isoDate(input.since),
            until: isoDate(input.until),
            after,
            limit: limit + 1,
          });
          const messages = found.slice(0, limit);
          const last = messages.at(-1);
          return {
            messages: messages.map(messageInfo),
            next: found.length > limit && last !== undefined ? cursorOf(last) : null,
          };
        }),
      read_message: ({ messageId }) =>
        Effect.gen(function* () {
          const detail = yield* sync
            .getDetail(messageId, { markSeen: false })
            .pipe(Effect.mapError(failure));
          const text = bodyAsText(detail).trim();
          return {
            ...messageInfo(detail),
            cc: formatAddressInput(detail.summary.cc),
            replyTo: formatAddressInput(detail.replyTo),
            attachments: detail.attachments
              .filter((attachment) => !attachment.inline)
              .map((attachment) => attachment.filename),
            text: text.slice(0, MAX_BODY_CHARS),
            truncated: text.length > MAX_BODY_CHARS,
          };
        }),
      mark_messages: ({ messageIds, read, flagged }) =>
        Effect.gen(function* () {
          if (read === undefined && flagged === undefined)
            return yield* fail("Pass read and/or flagged");
          const messages = yield* existing(messageIds);
          yield* withinRun(messages);
          const changes = [
            read === undefined ? null : read ? "read" : "unread",
            flagged === undefined ? null : flagged ? "flagged" : "not flagged",
          ].filter((change) => change !== null);
          yield* approved(
            {
              toolName: "mark_messages",
              detail: `Mark ${count(messages.length)} as ${changes.join(" and ")}:\n${describe(messages)}`,
            },
            "triage",
          );
          yield* actions
            .setFlags(
              messages.map((message) => message.summary.id),
              { seen: read, flagged },
            )
            .pipe(Effect.mapError(failure));
          return { updated: messages.length };
        }),
      move_messages: ({ messageIds, destination, folderId }) =>
        Effect.gen(function* () {
          if ((destination === undefined) === (folderId === undefined))
            return yield* fail("Pass either destination or folderId");
          const target: MoveTarget =
            folderId === undefined
              ? { _tag: "role", role: destination ?? "archive" }
              : { _tag: "mailbox", mailboxId: folderId };
          const messages = yield* existing(messageIds);
          yield* withinRun(messages);
          yield* approved(
            {
              toolName: "move_messages",
              detail: `Move ${count(messages.length)} to ${yield* folderName(target)}:\n${describe(messages)}`,
            },
            (yield* toTrash(target)) ? "cleanup" : "triage",
          );
          yield* actions
            .move(
              messages.map((message) => message.summary.id),
              target,
            )
            .pipe(Effect.mapError(failure));
          yield* movedByRun(movedOf(messages));
          return { moved: messages.length };
        }),
      delete_messages: ({ messageIds }) =>
        Effect.gen(function* () {
          const messages = yield* existing(messageIds);
          yield* withinRun(messages);
          yield* approved(
            {
              toolName: "delete_messages",
              detail: `Delete ${count(messages.length)}:\n${describe(messages)}`,
            },
            (yield* anyInTrash(messages)) ? PERMANENT_DELETE_NEED : "cleanup",
          );
          yield* actions
            .delete(messages.map((message) => message.summary.id))
            .pipe(Effect.mapError(failure));
          yield* movedByRun(movedOf(messages));
          return { deleted: messages.length };
        }),
      send_email: (input) =>
        Effect.gen(function* () {
          const accountId = yield* senderAccount(input);
          const to = yield* addresses("to", input.to);
          const cc = yield* addresses("cc", input.cc);
          const bcc = yield* addresses("bcc", input.bcc);
          const account = yield* store.getAccount(accountId);
          const text = withSignature(
            input.text,
            Option.match(account, { onNone: () => "", onSome: (a) => a.signature }),
          );
          const lines = [
            `From: ${Option.match(account, { onNone: () => "", onSome: (a) => a.email })}`,
            `To: ${formatAddressInput(to)}`,
            ...(cc.length > 0 ? [`Cc: ${formatAddressInput(cc)}`] : []),
            ...(bcc.length > 0 ? [`Bcc: ${formatAddressInput(bcc)}`] : []),
            `Subject: ${input.subject}`,
            ...(input.followUpDays === undefined ? [] : [reminder(input.followUpDays)]),
            "",
            text,
          ];
          yield* approved({ toolName: "send_email", detail: lines.join("\n") }, SEND_NEED);
          const result = yield* composer
            .send({
              accountId,
              to,
              cc,
              bcc,
              subject: input.subject,
              text,
              replyToMessageId: input.replyToMessageId ?? null,
              ...(input.followUpDays === undefined ? {} : { followUpDays: input.followUpDays }),
            })
            .pipe(Effect.mapError(failure));
          return {
            sent: true,
            messageIdHeader: result.messageIdHeader,
            refusedRecipients: [...result.rejected],
          };
        }),
      unsubscribe: ({ messageId }) =>
        Effect.gen(function* () {
          yield* permitted("cleanup");
          if ((yield* McpCaller)._tag === "rule") yield* withinRun(yield* existing([messageId]));
          const detail = yield* sync
            .getDetail(messageId, { markSeen: false })
            .pipe(Effect.mapError(failure));
          const target = detail.unsubscribe;
          if (target === null) return yield* fail("This message has no unsubscribe information");
          if (target.method === "link")
            return yield* fail(
              `This sender only offers an unsubscribe page. Open it to finish: ${target.target}`,
            );
          const method = target.method;
          const needs: AccessNeed = method === "mail" ? EMAIL_UNSUBSCRIBE_NEED : "cleanup";
          yield* permitted(needs);
          if (target.requestedAt !== null)
            return { method, requestedAt: target.requestedAt, alreadyRequested: true };
          const sender = formatAddressInput(detail.summary.from) || "unknown sender";
          const account = yield* store.getAccount(detail.summary.accountId);
          const from = Option.match(account, {
            onNone: () => "the receiving account",
            onSome: (a) => a.email,
          });
          const how =
            method === "oneClick"
              ? `One-click request to ${target.target}`
              : `Sends an unsubscribe email from ${from} to ${target.target}`;
          yield* approved(
            { toolName: "unsubscribe", detail: `Unsubscribe from ${sender}\n${how}` },
            needs,
          );
          const result = yield* unsubscriber.unsubscribe(messageId).pipe(Effect.mapError(failure));
          return { ...result, alreadyRequested: false };
        }),
      list_pending_senders: () =>
        Effect.gen(function* () {
          yield* screener.requireEnabled.pipe(Effect.mapError(failure));
          const pending = yield* screener.listSenders("pending");
          return {
            senders: pending.map((sender) => ({
              address: sender.address,
              name: sender.name,
              messageCount: sender.messageCount,
              subjects: sender.samples.map((sample) => sample.subject),
              suggestion:
                sender.suggestion === null
                  ? null
                  : `${SENDER_CATEGORY_LABELS[sender.suggestion.category]}: ${sender.suggestion.reason}`,
            })),
          };
        }),
      screen_sender: ({ address, decision }) =>
        Effect.gen(function* () {
          yield* screener.requireEnabled.pipe(Effect.mapError(failure));
          const normalized = normalizeSender(address);
          if (normalized === "") return yield* fail("Give a sender address");
          yield* senderWithinRun(normalized);
          const pending = yield* screener.listSenders("pending");
          const known = pending.find((sender) => sender.address === normalized);
          const label =
            known === undefined || known.name === "" ? normalized : `${known.name} <${normalized}>`;
          const verb = decision === "allow" ? "Allow" : "Deny";
          const effect =
            decision === "allow"
              ? "Their mail will show in the inbox."
              : "Their mail stays hidden from the inbox; nothing is deleted.";
          yield* approved(
            { toolName: "screen_sender", detail: `${verb} ${label}\n${effect}` },
            "triage",
          );
          const moved = yield* screener
            .decide([normalized], decision === "allow" ? "allowed" : "denied")
            .pipe(Effect.mapError(failure));
          yield* movedByRun(moved);
          return { address: normalized, decision: decision === "allow" ? "allowed" : "denied" };
        }),
      list_senders: ({ destination, query, limit }) =>
        destinations.list({ destination, query, limit: limit ?? 50 }).pipe(
          Effect.map((result) => ({
            total: result.total,
            senders: result.senders.map((sender) => ({
              address: sender.address,
              name: sender.name,
              destination: sender.destination,
              notify: sender.notify,
              decision: sender.decision,
              messageCount: sender.messageCount,
              unread: sender.unread,
            })),
          })),
        ),
      set_sender_destination: ({ address, destination }) =>
        Effect.gen(function* () {
          const normalized = normalizeSender(address);
          if (normalized === "") return yield* fail("Give a sender address");
          yield* senderWithinRun(normalized);
          const known = yield* destinations.list({ query: normalized, limit: 1 });
          const match = known.senders.find((sender) => sender.address === normalized);
          const label =
            match === undefined || match.name === "" ? normalized : `${match.name} <${normalized}>`;
          const from = match === undefined ? "" : ` from ${DESTINATION_LABELS[match.destination]}`;
          yield* approved(
            {
              toolName: "set_sender_destination",
              detail: `Move ${label}${from} to ${DESTINATION_LABELS[destination]}\nApplies to their past and future mail; nothing is moved on the mail server.`,
            },
            "triage",
          );
          yield* destinations
            .setDestination([normalized], destination)
            .pipe(Effect.mapError(failure));
          return { address: normalized, destination };
        }),
      set_sender_notifications: ({ address, notify }) =>
        Effect.gen(function* () {
          const normalized = normalizeSender(address);
          if (normalized === "") return yield* fail("Give a sender address");
          yield* senderWithinRun(normalized);
          const known = yield* destinations.list({ query: normalized, limit: 1 });
          const match = known.senders.find((sender) => sender.address === normalized);
          const label =
            match === undefined || match.name === "" ? normalized : `${match.name} <${normalized}>`;
          const current = yield* destinations.notifyOf(normalized);
          yield* approved(
            {
              toolName: "set_sender_notifications",
              detail: `Notify about mail from ${label}: ${SENDER_NOTIFY_LABELS[current]} → ${SENDER_NOTIFY_LABELS[notify]}`,
            },
            "triage",
          );
          yield* destinations.setNotify([normalized], notify).pipe(Effect.mapError(failure));
          return { address: normalized, notify };
        }),
      list_reply_later: () =>
        replyLater.list.pipe(
          Effect.map((entries) => ({
            entries: entries.map((entry) => ({
              id: entry.id,
              accountId: entry.accountId,
              subject: entry.subject,
              from: formatAddressInput(entry.from),
              addedAt: entry.addedAt,
              messageId: entry.messageId,
              date: entry.date,
              snoozedUntil: entry.snoozedUntil,
              draft: entry.draft?.status ?? null,
            })),
          })),
        ),
      add_to_reply_later: ({ messageId }) =>
        Effect.gen(function* () {
          const messages = yield* existing([messageId]);
          yield* approved(
            {
              toolName: "add_to_reply_later",
              detail: `Add to Reply later:\n${describe(messages)}`,
            },
            "triage",
          );
          const result = yield* replyLater.add([messageId]).pipe(Effect.mapError(failure));
          return { id: result.ids[0] ?? "" };
        }),
      remove_from_reply_later: ({ id }) =>
        Effect.gen(function* () {
          const entry = (yield* replyLater.list).find((candidate) => candidate.id === id);
          if (entry === undefined) return yield* fail("This conversation is not in Reply later");
          yield* replyLaterWithinRun(entry.messageId);
          yield* approved(
            {
              toolName: "remove_from_reply_later",
              detail: `Remove from Reply later:\n• "${entry.subject || "(no subject)"}" from ${formatAddressInput(entry.from) || "unknown sender"}`,
            },
            "triage",
          );
          yield* replyLater.remove([id]).pipe(Effect.mapError(failure));
          return { removed: true };
        }),
      list_waiting: () =>
        followUps.listWaiting.pipe(
          Effect.map((entries) => ({
            entries: entries.map((entry) => ({
              id: entry.id,
              accountId: entry.accountId,
              subject: entry.subject,
              to: formatAddressInput(entry.to),
              sentAt: entry.sentAt,
              remindAt: entry.remindAt,
              due: entry.due,
              messageId: entry.messageId,
            })),
          })),
        ),
      add_to_waiting: ({ messageId, days }) =>
        Effect.gen(function* () {
          const { message } = yield* followUps
            .sentMessage(messageId)
            .pipe(Effect.mapError(failure));
          yield* approved(
            {
              toolName: "add_to_waiting",
              detail: `Add to Waiting:\n${waitingLine(message.summary.subject, [
                ...message.summary.to,
                ...message.summary.cc,
              ])}\n${reminder(days)}`,
            },
            "triage",
          );
          return yield* followUps.add(messageId, days).pipe(Effect.mapError(failure));
        }),
      remove_from_waiting: ({ id }) =>
        Effect.gen(function* () {
          const entry = (yield* followUps.list).find((candidate) => candidate.id === id);
          if (entry === undefined) return yield* fail("This message is not in Waiting");
          yield* waitingWithinRun(entry.accountId);
          yield* approved(
            {
              toolName: "remove_from_waiting",
              detail: `Remove from Waiting:\n${waitingLine(entry.subject, entry.to)}`,
            },
            "triage",
          );
          yield* followUps.dismiss(id).pipe(Effect.mapError(failure));
          return { removed: true };
        }),
      ask_user: (input) =>
        Effect.gen(function* () {
          const caller = yield* McpCaller;
          if (caller._tag === "external") return yield* fail(NO_ASK_REFUSAL);
          if (caller._tag === "rule") return yield* fail(RULE_NO_ASK_REFUSAL);
          const asked = toAgentQuestions(input.questions);
          const answers = yield* threads.ask(caller.threadId, asked).pipe(Effect.mapError(failure));
          if (answers === null) return yield* fail("The user skipped the question");
          return {
            answers: asked.map((entry, index) => ({
              question: entry.question,
              answer: (answers[index] ?? []).join(", "),
            })),
          };
        }),
    });
  }),
);
