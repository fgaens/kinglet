import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import {
  ASSISTANT_INSTRUCTIONS_MAX,
  ASSISTANT_WRITING_STYLE_MAX,
  DEFAULT_SERVER_SETTINGS,
  ServerSettingsPatch,
  applySettingsPatch,
} from "../src/settings.ts";

describe("notification settings", () => {
  it("defaults to all Inbox mail and every assistant notification", () => {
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
    expect(DEFAULT_SERVER_SETTINGS.assistant).toEqual({
      instructions: "",
      writingStyle: "",
      autoTriage: false,
      autoDraft: false,
      rules: [],
    });
  });

  it("patches the instructions and keeps the other settings", () => {
    const next = applySettingsPatch(DEFAULT_SERVER_SETTINGS, {
      assistant: { instructions: "Answer in Dutch." },
    });
    expect(next.assistant).toMatchObject({ instructions: "Answer in Dutch.", writingStyle: "" });
    expect(next.screener).toEqual(DEFAULT_SERVER_SETTINGS.screener);
    expect(next.notifications).toEqual(DEFAULT_SERVER_SETTINGS.notifications);
    expect(applySettingsPatch(next, { screener: { enabled: true } }).assistant).toMatchObject({
      instructions: "Answer in Dutch.",
      writingStyle: "",
    });
    expect(
      applySettingsPatch(next, { assistant: { writingStyle: "- Short" } }).assistant,
    ).toMatchObject({
      instructions: "Answer in Dutch.",
      writingStyle: "- Short",
    });
    expect(applySettingsPatch(next, { assistant: { autoTriage: true } }).assistant).toEqual({
      instructions: "Answer in Dutch.",
      writingStyle: "",
      autoTriage: true,
      autoDraft: false,
      rules: [],
    });
  });

  it("refuses instructions over the limit", () => {
    const decode = Schema.decodeUnknownOption(ServerSettingsPatch);
    const text = (length: number) => ({ assistant: { instructions: "a".repeat(length) } });
    expect(decode(text(ASSISTANT_INSTRUCTIONS_MAX))._tag).toBe("Some");
    expect(decode(text(ASSISTANT_INSTRUCTIONS_MAX + 1))._tag).toBe("None");
    const style = (length: number) => ({ assistant: { writingStyle: "a".repeat(length) } });
    expect(decode(style(ASSISTANT_WRITING_STYLE_MAX))._tag).toBe("Some");
    expect(decode(style(ASSISTANT_WRITING_STYLE_MAX + 1))._tag).toBe("None");
  });
});
