import { it } from "@effect/vitest";
import type { IsoDateTime, UsageWindow } from "@kinglet/contracts";
import { Effect, Stream } from "effect";
import { describe, expect } from "vitest";
import { AgentProviderError, type RuntimeEvent } from "../src/agents/AgentProvider.ts";
import { FakeAgent } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, makeClient } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const window = (id: string, usedPercent: number): UsageWindow => ({
  id,
  kind: id === "five_hour" ? "session" : "weekly",
  label: id === "five_hour" ? "Session" : "Weekly",
  usedPercent,
  resetsAt: "2026-12-12T14:00:00.000Z" as IsoDateTime,
  windowDurationMins: id === "five_hour" ? 300 : 10080,
});

const percents = (windows: ReadonlyArray<UsageWindow>) =>
  windows.map((w) => [w.id, w.usedPercent] as const);

describe("usage limits", () => {
  it.live("refreshes, keeps bars after a failed probe and merges live updates", () => {
    const claude = new FakeAgent("claude", () =>
      Stream.fromIterable<RuntimeEvent>([
        { _tag: "SessionStarted", sessionId: "s" },
        { _tag: "UsageUpdated", windows: [window("five_hour", 80)] },
        { _tag: "MessageCompleted", messageId: "m", text: "ok" },
        { _tag: "TurnCompleted", usage: null },
      ]),
    );
    claude.usageProbe = Effect.succeed({
      plan: "max",
      windows: [window("five_hour", 42), window("seven_day", 10)],
      unavailable: null,
    });
    const codex = new FakeAgent("codex", () => Stream.empty);
    codex.usageProbe = Effect.succeed({
      plan: null,
      windows: [],
      unavailable: "Sign in to Codex with ChatGPT to see plan limits",
    });
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const usage = yield* client["usage.refresh"]();
      const byProvider = new Map(usage.map((entry) => [entry.provider, entry]));
      expect(byProvider.get("claude")?.plan).toBe("max");
      expect(percents(byProvider.get("claude")?.windows ?? [])).toEqual([
        ["five_hour", 42],
        ["seven_day", 10],
      ]);
      expect(byProvider.get("claude")?.checkedAt).not.toBeNull();
      expect(byProvider.get("codex")?.unavailable).toContain("Sign in to Codex");

      claude.usageProbe = Effect.fail(
        new AgentProviderError({ reason: "protocol", message: "usage endpoint down" }),
      );
      const failed = (yield* client["usage.refresh"]()).find((e) => e.provider === "claude");
      expect(percents(failed?.windows ?? [])).toEqual([
        ["five_hour", 42],
        ["seven_day", 10],
      ]);
      expect(failed?.unavailable).toBe("Refresh failed: usage endpoint down");

      yield* client["threads.create"]({
        provider: "claude",
        mode: "approval-required",
        contextMessageId: null,
        text: "Hi",
      });
      const live = yield* eventually(
        client["usage.get"]().pipe(
          Effect.map((entries) => {
            const entry = entries.find((e) => e.provider === "claude");
            return entry?.windows[0]?.usedPercent === 80 ? entry : undefined;
          }),
        ),
      );
      expect(percents(live.windows)).toEqual([
        ["five_hour", 80],
        ["seven_day", 10],
      ]);
      expect(live.unavailable).toBeNull();
    }).pipe(
      Effect.scoped,
      Effect.provide(
        makeTestApp({ fake: new FakeMailServer(), agents: [claude.adapter, codex.adapter] }),
      ),
    );
  });
});
