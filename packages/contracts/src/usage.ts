import * as Schema from "effect/Schema";
import { AgentProviderKind } from "./agents.ts";
import { IsoDateTime } from "./baseSchemas.ts";

export const UsageWindowKind = Schema.Literals(["session", "weekly", "monthly", "other"]);
export type UsageWindowKind = typeof UsageWindowKind.Type;

export const UsageWindow = Schema.Struct({
  id: Schema.String,
  kind: UsageWindowKind,
  label: Schema.String,
  usedPercent: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  resetsAt: Schema.NullOr(IsoDateTime),
  windowDurationMins: Schema.NullOr(Schema.Int),
});
export type UsageWindow = typeof UsageWindow.Type;

export const ProviderUsage = Schema.Struct({
  provider: AgentProviderKind,
  checkedAt: Schema.NullOr(IsoDateTime),
  plan: Schema.NullOr(Schema.String),
  windows: Schema.Array(UsageWindow),
  unavailable: Schema.NullOr(Schema.String),
});
export type ProviderUsage = typeof ProviderUsage.Type;

export const clampPercent = (value: number) =>
  Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;

export const mergeWindows = (
  previous: ReadonlyArray<UsageWindow>,
  update: ReadonlyArray<UsageWindow>,
): ReadonlyArray<UsageWindow> => {
  const byId = new Map(update.map((window) => [window.id, window]));
  const merged = previous.map((window) => byId.get(window.id) ?? window);
  const known = new Set(previous.map((window) => window.id));
  return [...merged, ...update.filter((window) => !known.has(window.id))];
};

export type UsageTone = "ok" | "warn" | "critical";

export const usageTone = (usedPercent: number): UsageTone =>
  usedPercent >= 90 ? "critical" : usedPercent >= 75 ? "warn" : "ok";

export const busiestWindow = (windows: ReadonlyArray<UsageWindow>) =>
  windows.reduce<UsageWindow | undefined>(
    (best, window) => (best === undefined || window.usedPercent > best.usedPercent ? window : best),
    undefined,
  );

export const formatResetsIn = (resetsAt: string | null, now: Date) => {
  if (resetsAt === null) return null;
  const ms = Date.parse(resetsAt) - now.getTime();
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return "resets now";
  return `resets in ${formatDuration(ms)}`;
};

export type PaceStatus = "under" | "on" | "ahead";

export interface UsagePace {
  readonly expectedPercent: number;
  readonly deltaPercent: number;
  readonly status: PaceStatus;
  readonly runsOutAt: Date | null;
}

export const usagePace = (window: UsageWindow, now: Date): UsagePace | null => {
  if (window.resetsAt === null || window.windowDurationMins === null) return null;
  const durationMs = window.windowDurationMins * 60_000;
  const resetsAt = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetsAt) || durationMs <= 0) return null;
  const elapsedMs = durationMs - (resetsAt - now.getTime());
  const elapsedShare = elapsedMs / durationMs;
  if (elapsedShare < 0.05 || elapsedShare > 1) return null;
  const expectedPercent = elapsedShare * 100;
  const deltaPercent = window.usedPercent - expectedPercent;
  const status: PaceStatus = deltaPercent > 10 ? "ahead" : deltaPercent < -10 ? "under" : "on";
  const runsOutMs =
    window.usedPercent > 0
      ? now.getTime() - elapsedMs + (elapsedMs * 100) / window.usedPercent
      : null;
  return {
    expectedPercent,
    deltaPercent,
    status,
    runsOutAt: runsOutMs !== null && runsOutMs < resetsAt ? new Date(runsOutMs) : null,
  };
};

export const formatDuration = (ms: number) => {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours === 0 ? `${days}d` : `${days}d ${restHours}h`;
};

export const describePace = (pace: UsagePace, now: Date) => {
  const points = Math.round(Math.abs(pace.deltaPercent));
  const base =
    pace.status === "on"
      ? "On pace"
      : pace.status === "under"
        ? `${points}% under pace`
        : `${points}% ahead of pace`;
  return pace.runsOutAt === null
    ? base
    : `${base} · runs out in ${formatDuration(pace.runsOutAt.getTime() - now.getTime())}`;
};

export const AUTOMATION_PAUSE_PERCENT = 90;

const hasReset = (window: UsageWindow, now: Date) => {
  if (window.resetsAt === null) return false;
  const resetsAt = Date.parse(window.resetsAt);
  return Number.isFinite(resetsAt) && resetsAt <= now.getTime();
};

export const automationPause = (windows: ReadonlyArray<UsageWindow>, now: Date): string | null => {
  const full = windows.find(
    (window) => window.usedPercent >= AUTOMATION_PAUSE_PERCENT && !hasReset(window, now),
  );
  if (full !== undefined) {
    return `${full.label} limit is ${Math.round(full.usedPercent)}% used`;
  }
  for (const window of windows) {
    const pace = usagePace(window, now);
    if (pace?.status === "ahead") {
      return `${window.label} usage is ${Math.round(pace.deltaPercent)}% ahead of pace`;
    }
  }
  return null;
};
