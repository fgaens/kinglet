import { describe, expect, it } from "vitest";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import { automationPause, describePace, usagePace, type UsageWindow } from "../src/usage.ts";

const now = new Date("2026-12-12T10:00:00.000Z");
const minutes = (value: number) => value * 60_000;

const window = (usedPercent: number, durationMins: number, resetsInMins: number): UsageWindow => ({
  id: "w",
  kind: "session",
  label: "Session",
  usedPercent,
  resetsAt: new Date(now.getTime() + minutes(resetsInMins)).toISOString() as IsoDateTime,
  windowDurationMins: durationMins,
});

describe("usagePace", () => {
  it("projects when a fast session runs out", () => {
    const pace = usagePace(window(60, 300, 240), now);
    expect(pace?.expectedPercent).toBeCloseTo(20);
    expect(pace?.deltaPercent).toBeCloseTo(40);
    expect(pace?.status).toBe("ahead");
    expect(pace?.runsOutAt?.getTime()).toBe(now.getTime() + minutes(40));
    expect(describePace(pace!, now)).toBe("40% ahead of pace · runs out in 40m");
  });

  it("reports slow usage as under pace without a run-out time", () => {
    const pace = usagePace(window(10, 7 * 24 * 60, 3.5 * 24 * 60), now);
    expect(pace?.status).toBe("under");
    expect(pace?.runsOutAt).toBeNull();
    expect(describePace(pace!, now)).toBe("40% under pace");
  });

  it("treats small differences as on pace", () => {
    const pace = usagePace(window(45, 300, 150), now);
    expect(pace?.status).toBe("on");
    expect(describePace(pace!, now)).toBe("On pace");
  });

  it("stays quiet early in a window or without timing", () => {
    expect(usagePace(window(30, 300, 295), now)).toBeNull();
    expect(usagePace({ ...window(30, 300, 100), windowDurationMins: null }, now)).toBeNull();
    expect(usagePace({ ...window(30, 300, 100), resetsAt: null }, now)).toBeNull();
  });

  it("projects a run-out only when it falls before the reset", () => {
    const close = usagePace(window(95, 300, 30), now);
    expect(close?.status).toBe("on");
    expect(close?.runsOutAt?.getTime()).toBeLessThan(now.getTime() + minutes(30));
    expect(describePace(close!, now)).toBe("On pace · runs out in 15m");
    expect(usagePace(window(85, 300, 30), now)?.runsOutAt).toBeNull();
  });
});

describe("automationPause", () => {
  it("pauses at 90% of any window", () => {
    expect(
      automationPause(
        [window(40, 300, 240), { ...window(92.4, 10_080, 9000), label: "Weekly" }],
        now,
      ),
    ).toBe("Weekly limit is 92% used");
    expect(automationPause([{ ...window(89.9, 300, 10), resetsAt: null }], now)).toBeNull();
  });

  it("pauses when a window is ahead of its pace", () => {
    expect(automationPause([window(65, 300, 150)], now)).toBe("Session usage is 15% ahead of pace");
  });

  it("does not pause on a window that has already reset", () => {
    expect(automationPause([window(95, 300, -5)], now)).toBeNull();
    expect(automationPause([window(95, 300, 5)], now)).toBe("Session limit is 95% used");
  });

  it("does not pause on pace, under pace or without usage", () => {
    expect(automationPause([window(60, 300, 150)], now)).toBeNull();
    expect(automationPause([window(10, 300, 150)], now)).toBeNull();
    expect(automationPause([], now)).toBeNull();
  });
});
