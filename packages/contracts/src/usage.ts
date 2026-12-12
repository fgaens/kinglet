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
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `resets in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `resets in ${hours}h` : `resets in ${hours}h ${rest}m`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours === 0 ? `resets in ${days}d` : `resets in ${days}d ${restHours}h`;
};
