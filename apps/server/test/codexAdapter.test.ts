import { it } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { describe, expect } from "vitest";
import type { TurnInput } from "../src/agents/AgentProvider.ts";
import { makeCodexAdapter } from "../src/agents/codex/CodexAdapter.ts";
import { makeTempHome } from "./support/testApp.ts";

const script = NodePath.join(import.meta.dirname, "support", "fakeCodexAppServer.mjs");

const setup = () => {
  const dir = makeTempHome();
  const log = NodePath.join(dir, "codex.log");
  process.env["FAKE_CODEX_LOG"] = log;
  const adapter = makeCodexAdapter(Effect.succeed({ command: process.execPath, args: [script] }));
  const sent = () =>
    NodeFs.existsSync(log)
      ? NodeFs.readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { method?: string; params?: Record<string, unknown> })
      : [];
  return { dir, adapter, sent };
};

const turn = (dir: string, overrides: Partial<TurnInput> = {}): TurnInput => ({
  text: "Hello",
  cwd: dir,
  mode: "approval-required",
  systemPrompt: "Be brief",
  resumeSessionId: null,
  mcp: { name: "kinglet", url: "http://127.0.0.1:1/mcp", headers: { Authorization: "Bearer t" } },
  requestApproval: () => Effect.succeed("approve"),
  ...overrides,
});

describe("Codex app-server adapter", () => {
  it.live("runs a turn and maps notifications", () => {
    const { dir, adapter, sent } = setup();
    return Effect.gen(function* () {
      const events = yield* adapter.runTurn(turn(dir)).pipe(Stream.runCollect);
      expect(events.map((event) => event._tag)).toEqual([
        "SessionStarted",
        "TextDelta",
        "ToolStarted",
        "ToolCompleted",
        "MessageCompleted",
        "UsageUpdated",
        "TurnCompleted",
      ]);
      expect(events).toContainEqual({
        _tag: "UsageUpdated",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 55,
            resetsAt: null,
            windowDurationMins: 300,
          },
        ],
      });
      expect(events).toContainEqual({
        _tag: "ToolCompleted",
        callId: "tool_1",
        output: "1 message",
        failed: false,
      });
      expect(events.at(-1)).toEqual({
        _tag: "TurnCompleted",
        usage: { inputTokens: 12, outputTokens: 3, costUsd: null, cumulative: false },
      });
      const start = sent().find((message) => message.method === "thread/start");
      expect(start?.params).toMatchObject({
        approvalPolicy: "untrusted",
        sandbox: "read-only",
        developerInstructions: "Be brief",
        config: {
          "features.shell_tool": false,
          "features.view_image": false,
          "features.computer_use": false,
          "features.plugins": false,
          "mcp_servers.notes.enabled": false,
          "mcp_servers.kinglet": {
            url: "http://127.0.0.1:1/mcp",
            http_headers: { Authorization: "Bearer t" },
            default_tools_approval_mode: "approve",
          },
        },
      });
      const config = start?.params?.["config"] as Record<string, unknown>;
      expect(Object.keys(config).filter((key) => key.endsWith(".enabled"))).toEqual([
        "mcp_servers.notes.enabled",
      ]);
      expect(sent().map((message) => message.method)).toContain("initialized");
    });
  });

  it.live("still starts when Codex cannot list its MCP servers", () => {
    const { dir, adapter, sent } = setup();
    process.env["FAKE_CODEX_CONFIG"] = "unsupported";
    return Effect.gen(function* () {
      const events = yield* adapter.runTurn(turn(dir)).pipe(Stream.runCollect);
      expect(events.at(-1)?._tag).toBe("TurnCompleted");
      const start = sent().find((message) => message.method === "thread/start");
      expect(start?.params?.["config"]).toMatchObject({ "features.plugins": false });
    }).pipe(Effect.ensuring(Effect.sync(() => delete process.env["FAKE_CODEX_CONFIG"])));
  });

  it.live("resumes the thread and answers approval requests", () => {
    const { dir, adapter, sent } = setup();
    return Effect.gen(function* () {
      const events = yield* adapter
        .runTurn(
          turn(dir, {
            text: "please approve",
            resumeSessionId: "thr_old",
            requestApproval: (request) =>
              Effect.succeed(request.detail === "rm -rf /tmp/x" ? "decline" : "approve"),
          }),
        )
        .pipe(Stream.runCollect);
      expect(events[0]).toEqual({ _tag: "SessionStarted", sessionId: "thr_old" });
      expect(events).toContainEqual({
        _tag: "MessageCompleted",
        messageId: "msg_1",
        text: "Hi decline",
      });
      expect(
        sent().find((message) => message.method === "thread/resume")?.params?.["threadId"],
      ).toBe("thr_old");
    });
  });

  it.live("fails the stream when the turn fails", () => {
    const { dir, adapter } = setup();
    return Effect.gen(function* () {
      const error = yield* adapter
        .runTurn(turn(dir, { text: "fail" }))
        .pipe(Stream.runDrain, Effect.flip);
      expect(error.message).toBe("Model overloaded");
    });
  });

  it.live("interrupts the turn on the server when the stream is interrupted", () => {
    const { dir, adapter, sent } = setup();
    return Effect.gen(function* () {
      const fiber = yield* adapter
        .runTurn(turn(dir, { text: "hang" }))
        .pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
      yield* Effect.sleep("500 millis");
      yield* Fiber.interrupt(fiber);
      expect(sent().map((message) => message.method)).toContain("turn/interrupt");
    });
  });

  it.live("reads plan limits from the app-server", () => {
    const { adapter } = setup();
    return Effect.gen(function* () {
      delete process.env["FAKE_CODEX_ACCOUNT"];
      const usage = yield* adapter.usage;
      expect(usage.plan).toBe("plus");
      expect(usage.unavailable).toBeNull();
      expect(usage.windows.map((w) => [w.id, w.kind, w.label, w.usedPercent])).toEqual([
        ["primary", "session", "Session", 42],
        ["secondary", "weekly", "Weekly", 10],
      ]);
      expect(usage.windows[0]?.resetsAt).toBe(new Date(1796000000 * 1000).toISOString());
      process.env["FAKE_CODEX_ACCOUNT"] = "none";
      const signedOut = yield* adapter.usage;
      delete process.env["FAKE_CODEX_ACCOUNT"];
      expect(signedOut.windows).toEqual([]);
      expect(signedOut.unavailable).toContain("Sign in to Codex");
    });
  });
});
