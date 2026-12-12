import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { it } from "@effect/vitest";
import { formatCost, formatTokens, type ThreadId } from "@kinglet/contracts";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { claudeEvents } from "../src/agents/claude/claudeEvents.ts";
import { accumulateUsage, emptyUsage, publicUsage } from "../src/agents/threadUsage.ts";
import { FakeAgent, reply } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, makeClient } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const claudeTurn = (inputTokens: number, outputTokens: number, costUsd: number) => ({
  inputTokens,
  outputTokens,
  costUsd,
  cumulative: true,
});

describe("accumulateUsage", () => {
  it("adds only the increase of running totals in one session", () => {
    const first = accumulateUsage(emptyUsage, "s1", claudeTurn(1000, 100, 0.01));
    const second = accumulateUsage(first, "s1", claudeTurn(1600, 180, 0.025));
    expect(publicUsage(second)).toEqual({
      inputTokens: 1600,
      outputTokens: 180,
      costUsd: 0.025,
      turns: 2,
    });
  });

  it("counts a new session or a reset in full", () => {
    const first = accumulateUsage(emptyUsage, "s1", claudeTurn(1000, 100, 0.01));
    const otherSession = accumulateUsage(first, "s2", claudeTurn(300, 30, 0.004));
    expect(publicUsage(otherSession).inputTokens).toBe(1300);
    const reset = accumulateUsage(otherSession, "s2", claudeTurn(200, 20, 0.002));
    expect(publicUsage(reset)).toMatchObject({ inputTokens: 1500, outputTokens: 150, turns: 3 });
    expect(publicUsage(reset).costUsd).toBeCloseTo(0.016);
  });

  it("adds per-turn reports and keeps an unknown cost unknown", () => {
    const codex = accumulateUsage(emptyUsage, "t1", {
      inputTokens: 500,
      outputTokens: 80,
      costUsd: null,
      cumulative: false,
    });
    const again = accumulateUsage(codex, "t1", {
      inputTokens: 200,
      outputTokens: 20,
      costUsd: null,
      cumulative: false,
    });
    expect(publicUsage(again)).toEqual({
      inputTokens: 700,
      outputTokens: 100,
      costUsd: null,
      turns: 2,
    });
  });
});

describe("Claude turn usage", () => {
  it("sums modelUsage across models and takes the reported cost", () => {
    const [event] = claudeEvents(
      {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "Hi",
        total_cost_usd: 0.031,
        usage: { input_tokens: 1, output_tokens: 1 },
        modelUsage: {
          "claude-opus-5-5": {
            inputTokens: 100,
            outputTokens: 40,
            cacheReadInputTokens: 900,
            cacheCreationInputTokens: 50,
            costUSD: 0.03,
          },
          "claude-haiku-5-5": {
            inputTokens: 10,
            outputTokens: 5,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            costUSD: 0.001,
          },
        },
      } as unknown as SDKMessage,
      { currentMessageId: null },
    ) as ReadonlyArray<{ readonly _tag: string; readonly usage?: unknown }>;
    expect(event).toEqual({
      _tag: "TurnCompleted",
      usage: { inputTokens: 1060, outputTokens: 45, costUsd: 0.031, cumulative: true },
    });
  });
});

describe("usage formatting", () => {
  it("formats tokens and cost compactly", () => {
    expect([formatTokens(950), formatTokens(18_400), formatTokens(250_000)]).toEqual([
      "950",
      "18.4k",
      "250k",
    ]);
    expect(formatTokens(1_250_000)).toBe("1.3M");
    expect([formatCost(0.004), formatCost(0.0612), formatCost(12.4)]).toEqual([
      "<$0.01",
      "$0.06",
      "$12",
    ]);
  });
});

describe("thread usage", () => {
  it.live("adds each finished turn to the conversation totals", () => {
    const claude = new FakeAgent("claude", reply("s", "Hi"));
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const thread = yield* client["threads.create"]({
        provider: "claude",
        mode: "approval-required",
        contextMessageId: null,
        text: "Hello",
      });
      const settled = (threadId: ThreadId, turns: number) =>
        eventually(
          client["threads.list"]().pipe(
            Effect.map((list) => list.find((entry) => entry.id === threadId)),
            Effect.map((entry) =>
              entry?.status._tag === "idle" && entry.usage.turns === turns ? entry : undefined,
            ),
          ),
        );
      yield* settled(thread.id, 1);
      yield* client["threads.send"]({ threadId: thread.id, text: "Again" });
      const done = yield* settled(thread.id, 2);
      expect(done.usage).toEqual({ inputTokens: 20, outputTokens: 10, costUsd: null, turns: 2 });
    }).pipe(
      Effect.scoped,
      Effect.provide(makeTestApp({ fake: new FakeMailServer(), agents: [claude.adapter] })),
    );
  });
});
