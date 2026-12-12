import { describe, expect, it } from "vitest";
import { snoozeOptions } from "../src/snooze.ts";

const local = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

const summary = (now: Date) =>
  snoozeOptions(now).map((option) => [option.id, option.until.getTime()]);

describe("snoozeOptions", () => {
  it("offers all four choices on a Tuesday morning", () => {
    expect(summary(local(8, 9, 40))).toEqual([
      ["later", local(8, 12).getTime()],
      ["tomorrow", local(9, 8).getTime()],
      ["weekend", local(12, 9).getTime()],
      ["nextWeek", local(14, 8).getTime()],
    ]);
  });

  it("drops later today and the weekend on Friday evening", () => {
    expect(summary(local(11, 19))).toEqual([
      ["tomorrow", local(12, 8).getTime()],
      ["nextWeek", local(14, 8).getTime()],
    ]);
  });

  it("picks the next Monday from a Sunday", () => {
    expect(snoozeOptions(local(13, 10)).at(-1)?.until.getTime()).toBe(local(14, 8).getTime());
  });

  it("picks the Monday after from a Monday", () => {
    expect(snoozeOptions(local(14, 10)).at(-1)?.until.getTime()).toBe(local(21, 8).getTime());
  });
});
