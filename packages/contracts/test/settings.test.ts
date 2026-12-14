import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  ASSISTANT_INSTRUCTIONS_MAX,
  DEFAULT_SERVER_SETTINGS,
  ServerSettingsPatch,
  applySettingsPatch,
} from "../src/settings.ts";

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

describe("assistant settings", () => {
  it("has no instructions by default", () => {
    expect(DEFAULT_SERVER_SETTINGS.assistant).toEqual({ instructions: "" });
  });

  it("patches the instructions and keeps the other settings", () => {
    const next = applySettingsPatch(DEFAULT_SERVER_SETTINGS, {
      assistant: { instructions: "Answer in Dutch." },
    });
    expect(next.assistant).toEqual({ instructions: "Answer in Dutch." });
    expect(next.screener).toEqual(DEFAULT_SERVER_SETTINGS.screener);
    expect(next.notifications).toEqual(DEFAULT_SERVER_SETTINGS.notifications);
    expect(applySettingsPatch(next, { screener: { enabled: true } }).assistant).toEqual({
      instructions: "Answer in Dutch.",
    });
  });

  it("refuses instructions over the limit", () => {
    const decode = Schema.decodeUnknownOption(ServerSettingsPatch);
    const text = (length: number) => ({ assistant: { instructions: "a".repeat(length) } });
    expect(decode(text(ASSISTANT_INSTRUCTIONS_MAX))._tag).toBe("Some");
    expect(decode(text(ASSISTANT_INSTRUCTIONS_MAX + 1))._tag).toBe("None");
  });
});
