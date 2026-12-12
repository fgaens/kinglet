import { describe, expect, it } from "vitest";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import {
  busiestWindow,
  formatResetsIn,
  mergeWindows,
  usageTone,
  type UsageWindow,
} from "../src/usage.ts";

const window = (id: string, usedPercent: number, resetsAt: string | null = null): UsageWindow => ({
  id,
  kind: id === "five_hour" ? "session" : "weekly",
  label: id,
  usedPercent,
  resetsAt: resetsAt as IsoDateTime | null,
  windowDurationMins: null,
});

describe("usage helpers", () => {
  it("merges updates by id and keeps the other windows", () => {
    const merged = mergeWindows(
      [window("five_hour", 10), window("seven_day", 20)],
      [window("five_hour", 80), window("seven_day_opus", 5)],
    );
    expect(merged.map((w) => [w.id, w.usedPercent])).toEqual([
      ["five_hour", 80],
      ["seven_day", 20],
      ["seven_day_opus", 5],
    ]);
  });

  it("colours the meter from 75% and 90%", () => {
    expect([74.9, 75, 89, 90].map(usageTone)).toEqual(["ok", "warn", "warn", "critical"]);
    expect(busiestWindow([window("a", 10), window("b", 93)])?.id).toBe("b");
    expect(busiestWindow([])).toBeUndefined();
  });

  it("formats the time until a reset", () => {
    const now = new Date("2026-12-12T10:00:00.000Z");
    expect(formatResetsIn("2026-12-12T10:20:00.000Z", now)).toBe("resets in 20m");
    expect(formatResetsIn("2026-12-12T12:30:00.000Z", now)).toBe("resets in 2h 30m");
    expect(formatResetsIn("2026-12-15T13:00:00.000Z", now)).toBe("resets in 3d 3h");
    expect(formatResetsIn("2026-12-12T09:00:00.000Z", now)).toBe("resets now");
    expect(formatResetsIn(null, now)).toBeNull();
  });
});
