import type { SDKControlGetUsageResponse, SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";
import { clampPercent, type IsoDateTime, type UsageWindow } from "@kinglet/contracts";
import type { UsageProbe } from "../AgentProvider.ts";

const WEEK_MINS = 7 * 24 * 60;

const CLAUDE_WINDOWS: Readonly<
  Record<string, Pick<UsageWindow, "kind" | "label" | "windowDurationMins">>
> = {
  five_hour: { kind: "session", label: "Session", windowDurationMins: 300 },
  seven_day: { kind: "weekly", label: "Weekly", windowDurationMins: WEEK_MINS },
  seven_day_opus: { kind: "weekly", label: "Weekly · Opus", windowDurationMins: WEEK_MINS },
  seven_day_sonnet: { kind: "weekly", label: "Weekly · Sonnet", windowDurationMins: WEEK_MINS },
};

const isoOrNull = (value: string | null | undefined) => {
  if (value === null || value === undefined) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? (new Date(ms).toISOString() as IsoDateTime) : null;
};

const isoFromEpochSeconds = (value: number | undefined) =>
  value === undefined || !Number.isFinite(value) || value <= 0
    ? null
    : (new Date(value * 1000).toISOString() as IsoDateTime);

export const claudeUsageProbe = (response: SDKControlGetUsageResponse): UsageProbe => {
  if (!response.rate_limits_available || response.rate_limits === null) {
    return {
      plan: response.subscription_type,
      windows: [],
      unavailable: "Plan limits do not apply to this sign-in",
    };
  }
  const windows: Array<UsageWindow> = [];
  for (const [id, shape] of Object.entries(CLAUDE_WINDOWS)) {
    const entry = (response.rate_limits as Readonly<Record<string, unknown>>)[id] as
      | { readonly utilization: number | null; readonly resets_at: string | null }
      | null
      | undefined;
    if (entry === null || entry === undefined || entry.utilization === null) continue;
    windows.push({
      id,
      ...shape,
      usedPercent: clampPercent(entry.utilization),
      resetsAt: isoOrNull(entry.resets_at),
    });
  }
  return { plan: response.subscription_type, windows, unavailable: null };
};

export const claudeRateLimitWindow = (info: SDKRateLimitInfo): UsageWindow | null => {
  const id = info.rateLimitType;
  const shape = id === undefined ? undefined : CLAUDE_WINDOWS[id];
  if (id === undefined || shape === undefined) return null;
  const usedPercent =
    info.utilization !== undefined
      ? clampPercent(info.utilization * 100)
      : info.status === "rejected"
        ? 100
        : null;
  if (usedPercent === null) return null;
  return { id, ...shape, usedPercent, resetsAt: isoFromEpochSeconds(info.resetsAt) };
};
