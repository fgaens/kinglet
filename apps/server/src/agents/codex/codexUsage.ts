import { clampPercent, type IsoDateTime, type UsageWindow } from "@kinglet/contracts";
import type { UsageProbe } from "../AgentProvider.ts";

const SESSION_MINS = 5 * 60;
const WEEK_MINS = 7 * 24 * 60;
const MONTH_MINS = 30 * 24 * 60;

type Json = Readonly<Record<string, unknown>>;

const asRecord = (value: unknown): Json =>
  typeof value === "object" && value !== null ? (value as Json) : {};

const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const isoFromEpochSeconds = (value: unknown) => {
  const seconds = num(value);
  return seconds === null || seconds <= 0
    ? null
    : (new Date(seconds * 1000).toISOString() as IsoDateTime);
};

const kindFor = (mins: number): UsageWindow["kind"] =>
  mins >= MONTH_MINS ? "monthly" : mins >= WEEK_MINS ? "weekly" : "session";

const labelFor = (kind: UsageWindow["kind"]) =>
  kind === "session" ? "Session" : kind === "weekly" ? "Weekly" : "Monthly";

export const codexUsageWindows = (raw: unknown): ReadonlyArray<UsageWindow> => {
  const snapshot = asRecord(raw);
  const limitId = snapshot["limitId"];
  if (typeof limitId === "string" && limitId !== "" && limitId !== "codex") return [];
  const monthlyPlan = snapshot["planType"] === "free" || snapshot["planType"] === "go";
  const positions = [
    ["primary", snapshot["primary"], monthlyPlan ? MONTH_MINS : SESSION_MINS],
    ["secondary", snapshot["secondary"], WEEK_MINS],
  ] as const;
  const windows: Array<UsageWindow> = [];
  for (const [id, value, fallbackMins] of positions) {
    const window = asRecord(value);
    const usedPercent = num(window["usedPercent"]);
    if (usedPercent === null) continue;
    const windowDurationMins = num(window["windowDurationMins"]) ?? fallbackMins;
    const kind = kindFor(windowDurationMins);
    windows.push({
      id,
      kind,
      label: labelFor(kind),
      usedPercent: clampPercent(usedPercent),
      resetsAt: isoFromEpochSeconds(window["resetsAt"]),
      windowDurationMins,
    });
  }
  return windows;
};

export const codexUsageProbe = (response: unknown): UsageProbe => {
  const record = asRecord(response);
  const byId = asRecord(record["rateLimitsByLimitId"]);
  const snapshot = byId["codex"] ?? record["rateLimits"];
  const plan = asRecord(snapshot)["planType"];
  return {
    plan: typeof plan === "string" ? plan : null,
    windows: codexUsageWindows(snapshot),
    unavailable: null,
  };
};
