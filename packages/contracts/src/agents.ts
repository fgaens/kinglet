import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";
import { MessageId, ThreadId, ThreadItemId } from "./ids.ts";

export const AgentProviderKind = Schema.Literals(["claude", "codex"]);
export type AgentProviderKind = typeof AgentProviderKind.Type;

export const RuntimeMode = Schema.Literals(["approval-required", "full-access"]);
export type RuntimeMode = typeof RuntimeMode.Type;

export const ProviderStatus = Schema.Struct({
  kind: AgentProviderKind,
  label: Schema.String,
  installed: Schema.Boolean,
  authenticated: Schema.Boolean,
  version: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
});
export type ProviderStatus = typeof ProviderStatus.Type;

export const ThreadStatus = Schema.Union([
  Schema.TaggedStruct("idle", {}),
  Schema.TaggedStruct("running", {}),
  Schema.TaggedStruct("awaitingApproval", {}),
  Schema.TaggedStruct("error", { message: Schema.String }),
]);
export type ThreadStatus = typeof ThreadStatus.Type;

export const AssistantThread = Schema.Struct({
  id: ThreadId,
  provider: AgentProviderKind,
  mode: RuntimeMode,
  title: Schema.String,
  contextMessageId: Schema.NullOr(MessageId),
  status: ThreadStatus,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type AssistantThread = typeof AssistantThread.Type;

export const ToolCallStatus = Schema.Literals(["running", "completed", "failed"]);
export type ToolCallStatus = typeof ToolCallStatus.Type;

export const ApprovalStatus = Schema.Literals(["pending", "approved", "declined"]);
export type ApprovalStatus = typeof ApprovalStatus.Type;

export const ThreadItem = Schema.Union([
  Schema.TaggedStruct("UserMessage", {
    id: ThreadItemId,
    text: Schema.String,
    createdAt: IsoDateTime,
  }),
  Schema.TaggedStruct("AssistantMessage", {
    id: ThreadItemId,
    text: Schema.String,
    streaming: Schema.Boolean,
    createdAt: IsoDateTime,
  }),
  Schema.TaggedStruct("ToolCall", {
    id: ThreadItemId,
    name: Schema.String,
    input: Schema.String,
    status: ToolCallStatus,
    output: Schema.NullOr(Schema.String),
    createdAt: IsoDateTime,
  }),
  Schema.TaggedStruct("Approval", {
    id: ThreadItemId,
    toolName: Schema.String,
    detail: Schema.String,
    status: ApprovalStatus,
    createdAt: IsoDateTime,
  }),
  Schema.TaggedStruct("Notice", {
    id: ThreadItemId,
    level: Schema.Literals(["info", "error"]),
    text: Schema.String,
    createdAt: IsoDateTime,
  }),
]);
export type ThreadItem = typeof ThreadItem.Type;

export const ThreadDetail = Schema.Struct({
  thread: AssistantThread,
  items: Schema.Array(ThreadItem),
});
export type ThreadDetail = typeof ThreadDetail.Type;

export const CreateThreadInput = Schema.Struct({
  provider: AgentProviderKind,
  mode: RuntimeMode,
  contextMessageId: Schema.NullOr(MessageId),
  text: Schema.String.check(Schema.isMinLength(1)),
});
export type CreateThreadInput = typeof CreateThreadInput.Type;

export const ApprovalDecision = Schema.Literals(["approve", "decline"]);
export type ApprovalDecision = typeof ApprovalDecision.Type;

export const AgentEvent = Schema.Union([
  Schema.TaggedStruct("ThreadsChanged", {}),
  Schema.TaggedStruct("ThreadChanged", { threadId: ThreadId }),
  Schema.TaggedStruct("TextDelta", {
    threadId: ThreadId,
    itemId: ThreadItemId,
    text: Schema.String,
  }),
  Schema.TaggedStruct("UsageChanged", {}),
]);
export type AgentEvent = typeof AgentEvent.Type;

export class AgentError extends Schema.TaggedError<AgentError>()("AgentError", {
  reason: Schema.Literals(["unavailable", "notFound", "busy", "provider"]),
  message: Schema.String,
}) {}

const MAIL_TOOL_LABELS: Readonly<Record<string, string>> = {
  list_accounts: "List accounts",
  list_folders: "List folders",
  search_messages: "Search mail",
  read_message: "Read message",
  mark_messages: "Mark messages",
  move_messages: "Move messages",
  delete_messages: "Delete messages",
  send_email: "Send email",
};

export const toolLabel = (name: string) => {
  const tool = /^(?:mcp__nai__|nai\.)?(\w+)$/.exec(name)?.[1];
  return (tool === undefined ? undefined : MAIL_TOOL_LABELS[tool]) ?? name;
};
