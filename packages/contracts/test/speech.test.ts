import { describe, expect, it } from "vitest";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import type { AccountId, MailboxId, MessageId } from "../src/ids.ts";
import type { MessageSummary } from "../src/mail.ts";
import { emailSpeech, speakableText, speechChunks } from "../src/speech.ts";

describe("speakableText", () => {
  it("removes Markdown syntax and link targets", () => {
    expect(speakableText("**Linus** asks about `lunch`, see [the doc](https://example.com)")).toBe(
      "Linus asks about lunch, see the doc",
    );
  });

  it("drops headings, list markers, quotes and spells URLs as link", () => {
    expect(
      speakableText(
        [
          "## Inbox",
          "",
          "1. **Grace**: review _before_ Friday",
          "- Details at https://example.com/doc",
          "> quoted",
          "",
          "---",
          "",
          "```",
          "code",
          "```",
        ].join("\n"),
      ),
    ).toBe("Inbox\n\nGrace: review before Friday\nDetails at link\nquoted\n\ncode");
  });

  it("keeps snake_case and arithmetic", () => {
    expect(speakableText("Use search_messages, 2 * 3 = 6")).toBe("Use search_messages, 2 * 3 = 6");
  });
});

describe("speechChunks", () => {
  it("joins sentences up to the limit and keeps paragraphs apart", () => {
    expect(speechChunks("One. Two! Three?\n\nFour.", 10)).toEqual(["One. Two!", "Three?", "Four."]);
  });

  it("splits a long sentence at a space", () => {
    const chunks = speechChunks(`${"word ".repeat(100).trim()}.`, 50);
    expect(chunks.every((chunk) => chunk.length <= 50)).toBe(true);
    expect(chunks.join(" ")).toBe(`${"word ".repeat(100).trim()}.`);
  });
});

describe("emailSpeech", () => {
  const summary: MessageSummary = {
    id: "m1" as MessageId,
    accountId: "a1" as AccountId,
    mailboxId: "b1" as MailboxId,
    subject: "Lunch on Thursday?",
    from: [{ name: "Linus", address: "linus@example.com" }],
    to: [],
    cc: [],
    date: "2026-12-12T10:00:00.000Z" as IsoDateTime,
    flags: { seen: true, flagged: false, answered: false, draft: false },
    hasAttachments: false,
    snippet: "",
    size: 1,
  };

  it("reads sender, subject and body", () => {
    expect(
      emailSpeech({ summary, text: "Shall we meet? Agenda: https://example.com/a", html: null }),
    ).toBe("From Linus.\nSubject: Lunch on Thursday?\n\nShall we meet? Agenda: link");
  });

  it("falls back to the address and a missing subject", () => {
    expect(
      emailSpeech({
        summary: { ...summary, subject: "", from: [{ name: "", address: "x@example.com" }] },
        text: null,
        html: "<p>Hi</p>",
      }),
    ).toBe("From x@example.com.\nSubject: no subject.\n\nHi");
  });
});
