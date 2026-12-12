import { describe, expect, it } from "vitest";
import { insertDictation } from "../src/lib/dictation.ts";

describe("insertDictation", () => {
  it("capitalises the start of a sentence", () => {
    expect(insertDictation("", 0, "what needs my attention")).toEqual({
      value: "What needs my attention",
      caret: 23,
    });
    expect(insertDictation("Thanks. ", 8, "see you thursday").value).toBe(
      "Thanks. See you thursday",
    );
    expect(insertDictation("Hi Jane,\n", 9, "  sounds   good ").value).toBe(
      "Hi Jane,\nSounds good",
    );
  });

  it("continues a sentence with a space", () => {
    expect(insertDictation("Hi Jane,", 8, "thanks for the update")).toEqual({
      value: "Hi Jane, thanks for the update",
      caret: 30,
    });
  });

  it("inserts at the caret above quoted text", () => {
    const reply = "\n\nOn Monday Linus wrote:\n> Lunch?";
    const result = insertDictation(reply, 0, "sounds good see you thursday");
    expect(result.value).toBe(`Sounds good see you thursday${reply}`);
    expect(result.caret).toBe(28);
  });

  it("separates from following text and ignores silence", () => {
    expect(insertDictation("Hello world", 6, "big").value).toBe("Hello big world");
    expect(insertDictation("Hello", 5, "   ")).toEqual({ value: "Hello", caret: 5 });
  });
});
