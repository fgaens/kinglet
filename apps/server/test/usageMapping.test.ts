import type { SDKControlGetUsageResponse, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import { claudeEvents } from "../src/agents/claude/claudeEvents.ts";
import { claudeRateLimitWindow, claudeUsageProbe } from "../src/agents/claude/claudeUsage.ts";
import { codexUsageWindows } from "../src/agents/codex/codexUsage.ts";

const usageResponse = (
  rateLimits: SDKControlGetUsageResponse["rate_limits"],
  available = true,
): SDKControlGetUsageResponse =>
  ({
    session: {} as SDKControlGetUsageResponse["session"],
    subscription_type: available ? "max" : null,
    rate_limits_available: available,
    rate_limits: rateLimits,
  }) as SDKControlGetUsageResponse;

describe("Claude usage", () => {
  it("maps plan windows and skips unknown utilisation", () => {
    const probe = claudeUsageProbe(
      usageResponse({
        five_hour: { utilization: 42, resets_at: "2026-12-12T14:00:00+00:00" },
        seven_day: { utilization: 10, resets_at: null },
        seven_day_opus: { utilization: null, resets_at: null },
      }),
    );
    expect(probe.plan).toBe("max");
    expect(probe.windows).toEqual([
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        windowDurationMins: 300,
        usedPercent: 42,
        resetsAt: "2026-12-12T14:00:00.000Z",
      },
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        windowDurationMins: 10080,
        usedPercent: 10,
        resetsAt: null,
      },
    ]);
  });

  it("reports sign-ins without plan limits", () => {
    const probe = claudeUsageProbe(usageResponse(null, false));
    expect(probe.windows).toEqual([]);
    expect(probe.unavailable).toBe("Plan limits do not apply to this sign-in");
  });

  it("turns rate limit events into window updates", () => {
    expect(
      claudeRateLimitWindow({
        status: "allowed_warning",
        rateLimitType: "five_hour",
        utilization: 0.8,
        resetsAt: 1796000000,
      }),
    ).toMatchObject({
      id: "five_hour",
      usedPercent: 80,
      resetsAt: new Date(1796000000 * 1000).toISOString(),
    });
    expect(
      claudeRateLimitWindow({ status: "rejected", rateLimitType: "seven_day" })?.usedPercent,
    ).toBe(100);
    expect(claudeRateLimitWindow({ status: "allowed", rateLimitType: "overage" })).toBeNull();
    const events = claudeEvents(
      {
        type: "rate_limit_event",
        rate_limit_info: { status: "allowed", rateLimitType: "seven_day", utilization: 0.25 },
        uuid: "00000000-0000-0000-0000-000000000000",
        session_id: "s",
      } as SDKMessage,
      { currentMessageId: null },
    );
    expect(events).toMatchObject([
      { _tag: "UsageUpdated", windows: [{ id: "seven_day", usedPercent: 25 }] },
    ]);
  });
});

describe("Codex usage", () => {
  it("derives window kinds from durations and plans", () => {
    expect(
      codexUsageWindows({
        limitId: "codex",
        primary: { usedPercent: 30, windowDurationMins: 300 },
        secondary: { usedPercent: 120, windowDurationMins: 10080 },
      }).map((w) => [w.id, w.kind, w.usedPercent]),
    ).toEqual([
      ["primary", "session", 30],
      ["secondary", "weekly", 100],
    ]);
    expect(
      codexUsageWindows({ planType: "free", primary: { usedPercent: 30 } }).map((w) => [
        w.kind,
        w.label,
        w.windowDurationMins,
      ]),
    ).toEqual([["monthly", "Monthly", 43200]]);
    expect(codexUsageWindows({ limitId: "gpt-5-pro", primary: { usedPercent: 1 } })).toEqual([]);
  });
});
