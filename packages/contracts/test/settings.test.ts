import { describe, expect, it } from "vitest";
import { DEFAULT_SERVER_SETTINGS, applySettingsPatch } from "../src/settings.ts";

describe("notification settings", () => {
  it("defaults to all Imbox mail and every assistant notification", () => {
    expect(DEFAULT_SERVER_SETTINGS.notifications).toEqual({
      newMail: "imbox",
      assistant: { finished: true, approval: true, question: true, failed: true },
    });
  });

  it("patches one assistant switch and keeps the rest", () => {
    const smart = applySettingsPatch(DEFAULT_SERVER_SETTINGS, {
      notifications: { newMail: "smart" },
    });
    const next = applySettingsPatch(smart, { notifications: { assistant: { finished: false } } });
    expect(next.notifications).toEqual({
      newMail: "smart",
      assistant: { finished: false, approval: true, question: true, failed: true },
    });
    expect(next.screener).toEqual(DEFAULT_SERVER_SETTINGS.screener);
  });
});
