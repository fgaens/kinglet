import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import {
  AgentError,
  AgentProviderKind,
  AgentEvent,
  ApprovalDecision,
  AssistantThread,
  CreateThreadInput,
  ProviderStatus,
  QuestionAnswers,
  ThreadDetail,
} from "./agents.ts";
import { AccountColor } from "./accountColors.ts";
import { Environment, EnvironmentDescription, EnvironmentError } from "./environment.ts";
import { ComposeError, Draft, FlagUpdate, MessageIds, MoveTarget, SendResult } from "./compose.ts";
import {
  DraftError,
  DraftSaveInput,
  DraftSaved,
  DraftSendError,
  DraftSendResult,
  DraftSummary,
  SavedDraft,
} from "./drafts.ts";
import { AccountId, DraftId, MailboxId, MessageId, ThreadId, ThreadItemId } from "./ids.ts";
import { AppNotification } from "./notifications.ts";
import {
  GoogleClientInput,
  OAuthLoginId,
  OAuthProviderStatus,
  OAuthStartInput,
  OAuthStartResult,
} from "./oauth.ts";
import { ProviderUsage } from "./usage.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { AccountDiscovery } from "./mailPresets.ts";
import {
  Account,
  AccountError,
  AddImapAccountInput,
  MailError,
  MailEvent,
  Mailbox,
  MessageDetail,
  MessageListInput,
  MessageListResult,
  MessageListScope,
} from "./mail.ts";
import { FollowUp, FollowUpError, FollowUpId } from "./followUps.ts";
import { ConversationId, MutedConversation, WatchedConversation } from "./conversations.ts";
import { MessageLocation, PendingMode } from "./delivery.ts";
import {
  ScreenedSender,
  ScreenerDecideInput,
  ScreenerError,
  ScreenerListInput,
  ScreenerSuggestInput,
  ScreenerSuggestResult,
  ScreenerSummary,
} from "./screener.ts";
import {
  DestinationSummary,
  SenderBundle,
  SenderError,
  SenderListInput,
  SenderListResult,
  SenderSuggestInput,
  SenderSuggestResult,
  SetDestinationInput,
  SetNotifyInput,
} from "./senders.ts";
import { SideDestination } from "./destinations.ts";
import {
  ReplyDraftAllResult,
  ReplyLaterAddResult,
  ReplyLaterEntry,
  ReplyLaterError,
  ReplyLaterId,
  ReplyLaterIds,
} from "./replyLater.ts";
import {
  ApproveDeviceInput,
  Device,
  DeviceError,
  DeviceId,
  PairingCode,
  PairingMatch,
  PairingRequestId,
  PairingWindow,
  SetDevicePermissionsInput,
} from "./devices.ts";
import { RemoteAccess, RemoteAccessError, RemoteAccessInput } from "./remoteAccess.ts";
import { ServerInfo } from "./server.ts";
import { ServerSettings, ServerSettingsPatch, SettingsError } from "./settings.ts";
import { Snooze } from "./snooze.ts";
import { MessageTriage, TriageError, TriageRunInput, TriageRunResult } from "./triage.ts";
import {
  AccessTokenCreated,
  AccessTokenId,
  AccessTokenInput,
  AgentAccess,
  AgentAccessError,
} from "./agentAccess.ts";
import { RuleError, RuleRunResult, RuleFolderScope, MailRuleId } from "./rules.ts";
import { UnsubscribeError, UnsubscribeResult } from "./unsubscribe.ts";
import { WritingStyleError, WritingStyleInput, WritingStyleResult } from "./writingStyle.ts";

export class KingletRpcs extends RpcGroup.make(
  Rpc.make("server.getInfo", { success: ServerInfo }),
  Rpc.make("environment.get", { success: Environment }),
  Rpc.make("environment.events", { success: Environment, stream: true }),
  Rpc.make("environment.rename", {
    payload: { name: Schema.NullOr(Schema.String) },
    success: EnvironmentDescription,
    error: EnvironmentError,
  }),
  Rpc.make("settings.get", { success: ServerSettings }),
  Rpc.make("settings.update", {
    payload: { patch: ServerSettingsPatch },
    success: ServerSettings,
    error: SettingsError,
  }),
  Rpc.make("settings.events", { success: ServerSettings, stream: true }),
  Rpc.make("accounts.list", { success: Schema.Array(Account) }),
  Rpc.make("accounts.addImap", {
    payload: AddImapAccountInput,
    success: Account,
    error: AccountError,
  }),
  Rpc.make("accounts.discover", { payload: { email: Schema.String }, success: AccountDiscovery }),
  Rpc.make("accounts.remove", { payload: { accountId: AccountId }, error: AccountError }),
  Rpc.make("accounts.syncNow", { payload: { accountId: AccountId }, error: AccountError }),
  Rpc.make("accounts.setSignature", {
    payload: { accountId: AccountId, signature: Schema.String },
    error: AccountError,
  }),
  Rpc.make("accounts.setColor", {
    payload: { accountId: AccountId, color: Schema.NullOr(AccountColor) },
    error: AccountError,
  }),
  Rpc.make("oauth.providers", { success: Schema.Array(OAuthProviderStatus) }),
  Rpc.make("oauth.setGoogleClient", { payload: GoogleClientInput, error: AccountError }),
  Rpc.make("oauth.clearGoogleClient", { error: AccountError }),
  Rpc.make("oauth.start", {
    payload: OAuthStartInput,
    success: OAuthStartResult,
    error: AccountError,
  }),
  Rpc.make("oauth.finish", {
    payload: { loginId: OAuthLoginId },
    success: Account,
    error: AccountError,
  }),
  Rpc.make("oauth.cancel", { payload: { loginId: OAuthLoginId } }),
  Rpc.make("mailboxes.list", { success: Schema.Array(Mailbox) }),
  Rpc.make("mailboxes.open", { payload: { mailboxId: MailboxId }, error: MailError }),
  Rpc.make("messages.list", { payload: MessageListInput, success: MessageListResult }),
  Rpc.make("messages.locate", {
    payload: { messageId: MessageId },
    success: MessageLocation,
    error: MailError,
  }),
  Rpc.make("messages.loadOlder", { payload: { scope: MessageListScope }, error: MailError }),
  Rpc.make("messages.get", {
    payload: { messageId: MessageId, markSeen: Schema.optional(Schema.Boolean) },
    success: MessageDetail,
    error: MailError,
  }),
  Rpc.make("messages.unsubscribe", {
    payload: { messageId: MessageId },
    success: UnsubscribeResult,
    error: UnsubscribeError,
  }),
  Rpc.make("messages.setFlags", {
    payload: { messageIds: MessageIds, flags: FlagUpdate },
    error: MailError,
  }),
  Rpc.make("messages.move", {
    payload: { messageIds: MessageIds, target: MoveTarget },
    error: MailError,
  }),
  Rpc.make("messages.markAllRead", { payload: { scope: MessageListScope }, error: MailError }),
  Rpc.make("messages.delete", { payload: { messageIds: MessageIds }, error: MailError }),
  Rpc.make("messages.snooze", {
    payload: { messageIds: MessageIds, until: IsoDateTime },
    error: MailError,
  }),
  Rpc.make("messages.unsnooze", { payload: { messageIds: MessageIds }, error: MailError }),
  Rpc.make("snooze.list", { success: Schema.Array(Snooze) }),
  Rpc.make("followUps.list", { success: Schema.Array(FollowUp) }),
  Rpc.make("conversations.mute", {
    payload: { messageId: MessageId },
    success: MutedConversation,
    error: MailError,
  }),
  Rpc.make("conversations.unmute", { payload: { id: ConversationId }, error: MailError }),
  Rpc.make("conversations.muted", { success: Schema.Array(MutedConversation) }),
  Rpc.make("conversations.watch", {
    payload: { messageId: MessageId },
    success: WatchedConversation,
    error: MailError,
  }),
  Rpc.make("conversations.unwatch", { payload: { id: ConversationId }, error: MailError }),
  Rpc.make("conversations.watched", { success: Schema.Array(WatchedConversation) }),
  Rpc.make("replyLater.list", { success: Schema.Array(ReplyLaterEntry) }),
  Rpc.make("replyLater.add", {
    payload: { messageIds: MessageIds },
    success: ReplyLaterAddResult,
    error: ReplyLaterError,
  }),
  Rpc.make("replyLater.remove", { payload: { ids: ReplyLaterIds }, error: ReplyLaterError }),
  Rpc.make("replyLater.draft", {
    payload: { id: ReplyLaterId, provider: AgentProviderKind },
    error: ReplyLaterError,
  }),
  Rpc.make("replyLater.draftAll", {
    payload: { provider: AgentProviderKind },
    success: ReplyDraftAllResult,
    error: ReplyLaterError,
  }),
  Rpc.make("replyLater.discardDraft", { payload: { id: ReplyLaterId }, error: ReplyLaterError }),
  Rpc.make("replyLater.cancelDrafts"),
  Rpc.make("followUps.dismiss", { payload: { id: FollowUpId }, error: FollowUpError }),
  Rpc.make("mail.send", { payload: { draft: Draft }, success: SendResult, error: ComposeError }),
  Rpc.make("mail.events", { success: MailEvent, stream: true }),
  Rpc.make("drafts.list", { success: Schema.Array(DraftSummary) }),
  Rpc.make("drafts.get", { payload: { id: DraftId }, success: Schema.NullOr(SavedDraft) }),
  Rpc.make("drafts.save", { payload: DraftSaveInput, success: DraftSaved, error: DraftError }),
  Rpc.make("drafts.send", {
    payload: DraftSaveInput,
    success: DraftSendResult,
    error: Schema.Union([DraftError, DraftSendError]),
  }),
  Rpc.make("drafts.discard", { payload: { id: DraftId } }),
  Rpc.make("triage.list", { success: Schema.Array(MessageTriage) }),
  Rpc.make("triage.run", {
    payload: TriageRunInput,
    success: TriageRunResult,
    error: TriageError,
  }),
  Rpc.make("screener.summary", { success: ScreenerSummary }),
  Rpc.make("screener.senders", {
    payload: ScreenerListInput,
    success: Schema.Array(ScreenedSender),
  }),
  Rpc.make("screener.decide", { payload: ScreenerDecideInput, error: ScreenerError }),
  Rpc.make("screener.suggest", {
    payload: ScreenerSuggestInput,
    success: ScreenerSuggestResult,
    error: ScreenerError,
  }),
  Rpc.make("senders.summary", { success: DestinationSummary }),
  Rpc.make("senders.list", { payload: SenderListInput, success: SenderListResult }),
  Rpc.make("senders.bundles", {
    payload: { destination: SideDestination, pending: Schema.optionalKey(PendingMode) },
    success: Schema.Array(SenderBundle),
  }),
  Rpc.make("senders.setDestination", { payload: SetDestinationInput, error: SenderError }),
  Rpc.make("senders.setNotify", { payload: SetNotifyInput, error: SenderError }),
  Rpc.make("senders.applySuggestions", { success: Schema.Int }),
  Rpc.make("senders.suggest", {
    payload: SenderSuggestInput,
    success: SenderSuggestResult,
    error: SenderError,
  }),
  Rpc.make("agents.providers", { success: Schema.Array(ProviderStatus) }),
  Rpc.make("threads.list", { success: Schema.Array(AssistantThread) }),
  Rpc.make("threads.create", {
    payload: CreateThreadInput,
    success: AssistantThread,
    error: AgentError,
  }),
  Rpc.make("threads.get", {
    payload: { threadId: ThreadId },
    success: ThreadDetail,
    error: AgentError,
  }),
  Rpc.make("threads.send", {
    payload: { threadId: ThreadId, text: Schema.String.check(Schema.isMinLength(1)) },
    error: AgentError,
  }),
  Rpc.make("threads.retry", {
    payload: { threadId: ThreadId, provider: AgentProviderKind },
    error: AgentError,
  }),
  Rpc.make("threads.interrupt", { payload: { threadId: ThreadId }, error: AgentError }),
  Rpc.make("threads.respond", {
    payload: { threadId: ThreadId, approvalId: ThreadItemId, decision: ApprovalDecision },
    error: AgentError,
  }),
  Rpc.make("threads.answer", {
    payload: {
      threadId: ThreadId,
      questionId: ThreadItemId,
      answers: Schema.NullOr(QuestionAnswers),
    },
    error: AgentError,
  }),
  Rpc.make("threads.unqueue", {
    payload: { threadId: ThreadId, queuedId: ThreadItemId },
    error: AgentError,
  }),
  Rpc.make("threads.sendQueued", {
    payload: { threadId: ThreadId, queuedId: ThreadItemId },
    error: AgentError,
  }),
  Rpc.make("threads.delete", { payload: { threadId: ThreadId }, error: AgentError }),
  Rpc.make("agent.events", { success: AgentEvent, stream: true }),
  Rpc.make("rules.run", {
    payload: { ruleId: MailRuleId, scope: RuleFolderScope },
    success: RuleRunResult,
    error: RuleError,
  }),
  Rpc.make("writingStyle.learn", {
    payload: WritingStyleInput,
    success: WritingStyleResult,
    error: WritingStyleError,
  }),
  Rpc.make("agentAccess.list", { success: AgentAccess }),
  Rpc.make("agentAccess.create", {
    payload: AccessTokenInput,
    success: AccessTokenCreated,
    error: AgentAccessError,
  }),
  Rpc.make("agentAccess.revoke", { payload: { id: AccessTokenId } }),
  Rpc.make("remoteAccess.get", { success: RemoteAccess }),
  Rpc.make("remoteAccess.events", { success: RemoteAccess, stream: true }),
  Rpc.make("remoteAccess.turnOn", {
    payload: RemoteAccessInput,
    success: RemoteAccess,
    error: RemoteAccessError,
  }),
  Rpc.make("remoteAccess.turnOff", { success: RemoteAccess, error: RemoteAccessError }),
  Rpc.make("remoteAccess.remove", { success: RemoteAccess, error: RemoteAccessError }),
  Rpc.make("remoteAccess.checkRoute", { success: RemoteAccess, error: RemoteAccessError }),
  Rpc.make("remoteAccess.dismissMoved", { success: RemoteAccess, error: RemoteAccessError }),
  Rpc.make("devices.list", { success: Schema.Array(Device) }),
  Rpc.make("devices.events", { success: Schema.Array(Device), stream: true }),
  Rpc.make("devices.openPairing", { success: PairingWindow, error: DeviceError, stream: true }),
  Rpc.make("devices.match", {
    payload: { code: PairingCode },
    success: PairingMatch,
    error: DeviceError,
  }),
  Rpc.make("devices.approve", { payload: ApproveDeviceInput, success: Device, error: DeviceError }),
  Rpc.make("devices.deny", { payload: { requestId: PairingRequestId }, error: DeviceError }),
  Rpc.make("devices.setPermissions", {
    payload: SetDevicePermissionsInput,
    success: Device,
    error: DeviceError,
  }),
  Rpc.make("devices.revoke", { payload: { deviceId: DeviceId } }),
  Rpc.make("usage.get", { success: Schema.Array(ProviderUsage) }),
  Rpc.make("usage.refresh", { success: Schema.Array(ProviderUsage) }),
  Rpc.make("notifications.events", { success: AppNotification, stream: true }),
) {}
