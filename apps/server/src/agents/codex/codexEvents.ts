import type { TokenUsage, RuntimeEvent } from "../AgentProvider.ts";
import { codexUsageWindows } from "./codexUsage.ts";

export interface CodexTurnState {
  threadId: string | null;
  turnId: string | null;
  usage: TokenUsage | null;
}

type Record_ = Readonly<Record<string, unknown>>;

const asRecord = (value: unknown): Record_ =>
  typeof value === "object" && value !== null ? (value as Record_) : {};

const str = (value: unknown) => (typeof value === "string" ? value : null);

const stringify = (value: unknown) => {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const mcpResultText = (result: unknown) => {
  const content = asRecord(result)["content"];
  if (!Array.isArray(content))
    return result === undefined || result === null ? null : stringify(result);
  return content.map((block) => str(asRecord(block)["text"]) ?? "").join("");
};

export type CodexNotificationResult =
  | { readonly _tag: "events"; readonly events: ReadonlyArray<RuntimeEvent> }
  | { readonly _tag: "completed"; readonly events: ReadonlyArray<RuntimeEvent> }
  | { readonly _tag: "failed"; readonly message: string };

const none: CodexNotificationResult = { _tag: "events", events: [] };

export const codexNotification = (
  method: string,
  rawParams: unknown,
  state: CodexTurnState,
): CodexNotificationResult => {
  const params = asRecord(rawParams);
  if (
    state.threadId !== null &&
    str(params["threadId"]) !== null &&
    params["threadId"] !== state.threadId
  ) {
    return none;
  }
  switch (method) {
    case "item/agentMessage/delta": {
      const itemId = str(params["itemId"]);
      const delta = str(params["delta"]);
      return itemId === null || delta === null
        ? none
        : { _tag: "events", events: [{ _tag: "TextDelta", messageId: itemId, text: delta }] };
    }
    case "item/started":
    case "item/completed": {
      const item = asRecord(params["item"]);
      const id = str(item["id"]);
      if (id === null) return none;
      const completed = method === "item/completed";
      switch (item["type"]) {
        case "agentMessage":
          return completed
            ? {
                _tag: "events",
                events: [
                  { _tag: "MessageCompleted", messageId: id, text: str(item["text"]) ?? "" },
                ],
              }
            : none;
        case "commandExecution":
          return {
            _tag: "events",
            events: [
              completed
                ? {
                    _tag: "ToolCompleted",
                    callId: id,
                    output: str(item["aggregatedOutput"]),
                    failed: item["status"] !== "completed",
                  }
                : {
                    _tag: "ToolStarted",
                    callId: id,
                    name: "shell",
                    input: str(item["command"]) ?? "",
                  },
            ],
          };
        case "mcpToolCall":
          return {
            _tag: "events",
            events: [
              completed
                ? {
                    _tag: "ToolCompleted",
                    callId: id,
                    output:
                      str(asRecord(item["error"])["message"]) ?? mcpResultText(item["result"]),
                    failed: item["status"] !== "completed",
                  }
                : {
                    _tag: "ToolStarted",
                    callId: id,
                    name: `${str(item["server"]) ?? "mcp"}.${str(item["tool"]) ?? "tool"}`,
                    input: stringify(item["arguments"] ?? {}),
                  },
            ],
          };
        default:
          return none;
      }
    }
    case "account/rateLimits/updated": {
      const windows = codexUsageWindows(params["rateLimits"]);
      return windows.length === 0
        ? none
        : { _tag: "events", events: [{ _tag: "UsageUpdated", windows }] };
    }
    case "thread/tokenUsage/updated": {
      const last = asRecord(asRecord(params["tokenUsage"])["last"]);
      const input = last["inputTokens"];
      const output = last["outputTokens"];
      if (typeof input === "number" && typeof output === "number") {
        state.usage = {
          inputTokens: input,
          outputTokens: output,
          costUsd: null,
          cumulative: false,
        };
      }
      return none;
    }
    case "error": {
      if (params["willRetry"] === true) return none;
      const message = str(asRecord(params["error"])["message"]) ?? "Codex reported an error";
      return { _tag: "events", events: [{ _tag: "Error", message }] };
    }
    case "turn/completed": {
      const turn = asRecord(params["turn"]);
      if (state.turnId !== null && str(turn["id"]) !== null && turn["id"] !== state.turnId)
        return none;
      if (turn["status"] === "failed") {
        return {
          _tag: "failed",
          message: str(asRecord(turn["error"])["message"]) ?? "Codex could not finish the turn",
        };
      }
      return { _tag: "completed", events: [{ _tag: "TurnCompleted", usage: state.usage }] };
    }
    default:
      return none;
  }
};
