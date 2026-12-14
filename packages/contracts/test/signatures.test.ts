import { describe, expect, it } from "vitest";
import { signatureBlock, signedText, swapSignature, withSignature } from "../src/signatures.ts";

const quote = "\n\nOn Tue, 01 Dec 2026 10:00:00 GMT, Bob <bob@example.com> wrote:\n> Lunch?\n";
const forwarded =
  "\n\n---------- Forwarded message ----------\nFrom: Bob <bob@example.com>\n\nLunch?\n";

describe("signatures", () => {
  it("builds a block with a blank line and the delimiter, or nothing", () => {
    expect(signatureBlock("  Jane Doe\nExample BV \n")).toBe("\n\n-- \nJane Doe\nExample BV");
    expect(signatureBlock("   ")).toBe("");
  });

  it("puts the block after the body and before the quoted text", () => {
    expect(signedText("", "Jane Doe")).toBe("\n\n-- \nJane Doe");
    expect(signedText("", "Jane Doe", quote)).toBe(`\n\n-- \nJane Doe${quote}`);
    expect(signedText("Noon works.", "Jane Doe", quote)).toBe(
      `Noon works.\n\n-- \nJane Doe${quote}`,
    );
    expect(signedText("Noon works.", "", quote)).toBe(`Noon works.${quote}`);
  });

  it("signs text that skips the editor once", () => {
    expect(withSignature("Hi Bob\n", "Jane Doe")).toBe("Hi Bob\n\n-- \nJane Doe");
    expect(withSignature("Hi Bob\n\nJane Doe", "Jane Doe")).toBe("Hi Bob\n\nJane Doe");
    expect(withSignature("Hi Bob", "  ")).toBe("Hi Bob");
  });

  it("still signs text that only mentions the signature", () => {
    expect(withSignature("Hi Jane, thanks for the update", "Jane")).toBe(
      "Hi Jane, thanks for the update\n\n-- \nJane",
    );
    const signedAboveQuote = `Sure${signatureBlock("Jane")}${quote}`;
    expect(withSignature(signedAboveQuote, "Jane")).toBe(signedAboveQuote);
  });

  it("swaps an untouched block when the account changes", () => {
    const text = `Hello${signatureBlock("Jane Doe")}${quote}`;
    expect(swapSignature(text, "Jane Doe", "J. Doe\nExample BV")).toBe(
      `Hello\n\n-- \nJ. Doe\nExample BV${quote}`,
    );
    expect(swapSignature(text, "Jane Doe", "")).toBe(`Hello${quote}`);
    expect(swapSignature(text, "Jane Doe", "Jane Doe")).toBe(text);
  });

  it("leaves the text alone when the user changed the block", () => {
    const edited = "Hello\n\n-- \nJane";
    expect(swapSignature(edited, "Jane Doe", "J. Doe")).toBe(edited);
  });

  it("adds the block when the previous account had none", () => {
    expect(swapSignature("Hello", "", "Jane Doe")).toBe("Hello\n\n-- \nJane Doe");
    expect(swapSignature(`FYI${forwarded}`, "", "Jane Doe")).toBe(
      `FYI\n\n-- \nJane Doe${forwarded}`,
    );
  });
});
