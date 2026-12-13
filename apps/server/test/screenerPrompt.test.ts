import { describe, expect, it } from "vitest";
import { parseSuggestions, screenerPrompt } from "../src/agents/screenerPrompt.ts";

const addresses = ["jane.doe@example.com", "news@example.org", "sales@example.org"];

describe("parseSuggestions", () => {
  it("reads suggestions from an answer with prose around the JSON", () => {
    const text = `Sure:\n[{"address":"Jane.Doe@Example.com","category":"Person","reason":"Writes personally"},{"address":"news@example.org","category":"newsletter"}]\nDone.`;
    expect(parseSuggestions(text, addresses)).toEqual([
      { address: "jane.doe@example.com", category: "person", reason: "Writes personally" },
      { address: "news@example.org", category: "newsletter", reason: "" },
    ]);
  });

  it("drops unknown addresses, unknown categories and duplicates", () => {
    const text = JSON.stringify([
      { address: "someone@example.net", category: "person", reason: "" },
      { address: "news@example.org", category: "spam", reason: "" },
      { address: "sales@example.org", category: "outreach", reason: "Sales pitch" },
      { address: "sales@example.org", category: "person", reason: "Again" },
      { category: "person" },
    ]);
    expect(parseSuggestions(text, addresses)).toEqual([
      { address: "sales@example.org", category: "outreach", reason: "Sales pitch" },
    ]);
  });

  it("clips long reasons and survives answers without JSON", () => {
    const [suggestion] = parseSuggestions(
      JSON.stringify([
        { address: "news@example.org", category: "transactional", reason: "word ".repeat(60) },
      ]),
      addresses,
    );
    expect(suggestion?.reason.length).toBe(120);
    expect(parseSuggestions("I cannot help with that [sic].", addresses)).toEqual([]);
  });

  it("lists senders with their samples in the prompt", () => {
    const prompt = screenerPrompt([
      {
        address: "news@example.org",
        name: "Weekly News",
        messageCount: 2,
        samples: [{ subject: "This   week", snippet: "Top stories" }],
      },
    ]);
    expect(prompt).toContain('"address": "news@example.org"');
    expect(prompt).toContain('"subject": "This week"');
    expect(prompt).toContain("outreach");
  });
});
