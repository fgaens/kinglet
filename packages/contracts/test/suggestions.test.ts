import { describe, expect, it } from "vitest";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import type { MessageDetail } from "../src/mail.ts";
import type { AccountId, MailboxId, MessageId } from "../src/ids.ts";
import { suggestedPrompts } from "../src/suggestions.ts";

const message = (
  from: string,
  subject: string,
  text: string,
): Pick<MessageDetail, "summary" | "text" | "html"> => ({
  summary: {
    id: "m1" as MessageId,
    accountId: "a1" as AccountId,
    mailboxId: "b1" as MailboxId,
    subject,
    from: [{ name: "", address: from }],
    to: [],
    cc: [],
    date: "2026-12-12T10:00:00.000Z" as IsoDateTime,
    flags: { seen: false, flagged: false, answered: false, draft: false },
    hasAttachments: false,
    snippet: "",
    size: 1,
  },
  text,
  html: null,
});

const ids = (detail: Parameters<typeof suggestedPrompts>[0]) =>
  suggestedPrompts(detail).map((p) => p.id);

describe("suggestedPrompts", () => {
  it("offers inbox prompts without a message", () => {
    expect(ids(null)).toEqual(["attention", "waiting", "unread"]);
  });

  it("skips replies to automated senders", () => {
    expect(ids(message("no-reply@example.com", "Your receipt", "Thanks for your order"))).toEqual([
      "summarize",
    ]);
    expect(ids(message("alerts.notifications@example.com", "Hi", "x"))).toEqual(["summarize"]);
  });

  it("suggests to-dos when dates or deadlines appear", () => {
    expect(ids(message("jane@example.com", "Proposal", "Please review before Friday."))).toEqual([
      "summarize",
      "reply",
      "todos",
    ]);
    expect(ids(message("jane@example.com", "Hello", "Just saying hi."))).toEqual([
      "summarize",
      "reply",
    ]);
  });

  it("suggests a translation for mostly non-Latin text", () => {
    expect(
      ids(message("jane@example.com", "Привет", "Как у тебя дела? Давно не виделись, напиши мне.")),
    ).toContain("translate");
  });
});
