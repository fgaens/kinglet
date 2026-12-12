import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { AgentProviderError, type RuntimeEvent, type TokenUsage } from "../AgentProvider.ts";
import { claudeRateLimitWindow } from "./claudeUsage.ts";

export interface ClaudeStreamState {
  currentMessageId: string | null;
}

const stringify = (value: unknown) => {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
};

const toolResultText = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block: unknown) =>
        typeof block === "object" &&
        block !== null &&
        "text" in block &&
        typeof block.text === "string"
          ? block.text
          : "",
      )
      .join("");
  }
  return stringify(content);
};

const claudeTurnUsage = (
  message: Extract<SDKMessage, { readonly type: "result"; readonly subtype: "success" }>,
): TokenUsage => {
  const models = Object.values(message.modelUsage ?? {});
  if (models.length === 0) {
    return {
      inputTokens:
        message.usage.input_tokens +
        (message.usage.cache_read_input_tokens ?? 0) +
        (message.usage.cache_creation_input_tokens ?? 0),
      outputTokens: message.usage.output_tokens,
      costUsd: null,
      cumulative: false,
    };
  }
  return {
    inputTokens: models.reduce(
      (sum, model) =>
        sum + model.inputTokens + model.cacheReadInputTokens + model.cacheCreationInputTokens,
      0,
    ),
    outputTokens: models.reduce((sum, model) => sum + model.outputTokens, 0),
    costUsd: Number.isFinite(message.total_cost_usd) ? message.total_cost_usd : null,
    cumulative: true,
  };
};

export const claudeEvents = (
  message: SDKMessage,
  state: ClaudeStreamState,
): ReadonlyArray<RuntimeEvent> | AgentProviderError => {
  switch (message.type) {
    case "system":
      return message.subtype === "init"
        ? [{ _tag: "SessionStarted", sessionId: message.session_id }]
        : [];
    case "stream_event": {
      if (message.parent_tool_use_id !== null) return [];
      const event = message.event;
      if (event.type === "message_start") {
        state.currentMessageId = event.message.id;
        return [];
      }
      if (
        event.type === "content_block_delta" &&
        event.delta.type === "text_delta" &&
        state.currentMessageId !== null
      ) {
        return [{ _tag: "TextDelta", messageId: state.currentMessageId, text: event.delta.text }];
      }
      return [];
    }
    case "assistant": {
      if (message.parent_tool_use_id !== null) return [];
      const events: Array<RuntimeEvent> = [];
      let text = "";
      for (const block of message.message.content) {
        if (block.type === "text") text += block.text;
        if (block.type === "tool_use") {
          events.push({
            _tag: "ToolStarted",
            callId: block.id,
            name: block.name,
            input: stringify(block.input),
          });
        }
      }
      if (text !== "") {
        events.unshift({ _tag: "MessageCompleted", messageId: message.message.id, text });
      }
      return events;
    }
    case "user": {
      if (message.parent_tool_use_id !== null || typeof message.message.content === "string")
        return [];
      const events: Array<RuntimeEvent> = [];
      for (const block of message.message.content) {
        if (block.type === "tool_result") {
          events.push({
            _tag: "ToolCompleted",
            callId: block.tool_use_id,
            output: toolResultText(block.content),
            failed: block.is_error === true,
          });
        }
      }
      return events;
    }
    case "rate_limit_event": {
      const window = claudeRateLimitWindow(message.rate_limit_info);
      return window === null ? [] : [{ _tag: "UsageUpdated", windows: [window] }];
    }
    case "result": {
      if (message.subtype === "success" && !message.is_error) {
        return [{ _tag: "TurnCompleted", usage: claudeTurnUsage(message) }];
      }
      const errors = "errors" in message && Array.isArray(message.errors) ? message.errors : [];
      const detail =
        errors.length > 0
          ? errors.join("; ")
          : message.subtype === "success"
            ? message.result
            : message.subtype;
      return new AgentProviderError({ reason: "protocol", message: `Claude stopped: ${detail}` });
    }
    default:
      return [];
  }
};
