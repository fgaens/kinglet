import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  AgentProviderError,
  type RuntimeEvent,
  type TurnInput,
} from "../src/agents/AgentProvider.ts";
import { claudeOptions } from "../src/agents/claude/ClaudeAdapter.ts";
import { claudeEvents, type ClaudeStreamState } from "../src/agents/claude/claudeEvents.ts";

const map = (messages: ReadonlyArray<unknown>) => {
  const state: ClaudeStreamState = { currentMessageId: null };
  return messages.flatMap((message): ReadonlyArray<RuntimeEvent | AgentProviderError> => {
    const result = claudeEvents(message as SDKMessage, state);
    return result instanceof AgentProviderError ? [result] : result;
  });
};

describe("claudeEvents", () => {
  it("maps init, text deltas, tool use, tool results and the result", () => {
    const events = map([
      { type: "system", subtype: "init", session_id: "sess-1" },
      {
        type: "stream_event",
        parent_tool_use_id: null,
        event: { type: "message_start", message: { id: "msg_1" } },
      },
      {
        type: "stream_event",
        parent_tool_use_id: null,
        event: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Hel" },
        },
      },
      {
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          id: "msg_1",
          content: [
            { type: "text", text: "Hello" },
            { type: "tool_use", id: "tu_1", name: "mcp__kinglet__archive", input: { id: "m1" } },
          ],
        },
      },
      {
        type: "user",
        parent_tool_use_id: null,
        message: {
          content: [
            { type: "tool_result", tool_use_id: "tu_1", content: [{ type: "text", text: "done" }] },
          ],
        },
      },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "Hello",
        usage: { input_tokens: 3, cache_read_input_tokens: 7, output_tokens: 2 },
      },
    ]);
    expect(events).toEqual([
      { _tag: "SessionStarted", sessionId: "sess-1" },
      { _tag: "TextDelta", messageId: "msg_1", text: "Hel" },
      { _tag: "MessageCompleted", messageId: "msg_1", text: "Hello" },
      { _tag: "ToolStarted", callId: "tu_1", name: "mcp__kinglet__archive", input: '{"id":"m1"}' },
      { _tag: "ToolCompleted", callId: "tu_1", output: "done", failed: false },
      {
        _tag: "TurnCompleted",
        usage: { inputTokens: 10, outputTokens: 2, costUsd: null, cumulative: false },
      },
    ]);
  });

  it("turns an error result into a provider error", () => {
    const [error] = map([
      { type: "result", subtype: "error_during_execution", is_error: true, errors: ["boom"] },
    ]);
    expect(error).toBeInstanceOf(AgentProviderError);
    expect((error as AgentProviderError).message).toBe("Claude stopped: boom");
  });
});

describe("claudeOptions", () => {
  const input: TurnInput = {
    text: "Hi",
    cwd: "/tmp/ws",
    mode: "approval-required",
    systemPrompt: "Be brief",
    resumeSessionId: "sess-1",
    mcp: {
      name: "kinglet",
      url: "http://127.0.0.1:4870/mcp",
      headers: { Authorization: "Bearer t" },
    },
    requestApproval: () => Effect.succeed("approve"),
  };
  const canUseTool = async () => ({ behavior: "deny" as const, message: "no" });

  it("disables built-in tools, resumes and routes permissions to the user", () => {
    const options = claudeOptions(input, canUseTool, null);
    expect(options).toMatchObject({
      cwd: "/tmp/ws",
      tools: [],
      settingSources: [],
      resume: "sess-1",
      permissionMode: "default",
      allowedTools: ["mcp__kinglet__*"],
      mcpServers: {
        kinglet: {
          type: "http",
          url: "http://127.0.0.1:4870/mcp",
          headers: { Authorization: "Bearer t" },
        },
      },
    });
    expect(options.canUseTool).toBe(canUseTool);
  });

  it("skips permission prompts in full-access mode", () => {
    const options = claudeOptions({ ...input, mode: "full-access" }, canUseTool, "/bin/claude");
    expect(options.permissionMode).toBe("bypassPermissions");
    expect(options.canUseTool).toBeUndefined();
    expect(options.pathToClaudeCodeExecutable).toBe("/bin/claude");
  });
});
