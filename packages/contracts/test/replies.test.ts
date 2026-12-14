import { describe, expect, it } from "vitest";
import { formatAddressInput, parseAddressList } from "../src/addresses.ts";
import type { MessageDetail } from "../src/mail.ts";
import { replyDraft, threadingHeaders } from "../src/replies.ts";

const detail = (overrides: Partial<MessageDetail["summary"]> = {}): MessageDetail =>
  ({
    summary: {
      id: "m1",
      accountId: "a1",
      mailboxId: "b1",
      subject: "Plans",
      from: [{ name: "Bob", address: "bob@example.com" }],
      to: [
        { name: "Jane", address: "jane@example.com" },
        { name: "Carol", address: "carol@example.com" },
      ],
      cc: [{ name: "Dan", address: "dan@example.com" }],
      date: "2026-12-01T10:00:00.000Z",
      flags: { seen: true, flagged: false, answered: false, draft: false },
      hasAttachments: false,
      snippet: "",
      size: 1,
      ...overrides,
    },
    messageIdHeader: "<a@x>",
    inReplyTo: null,
    references: ["<r@x>"],
    replyTo: [],
    text: "Line one\nLine two",
    html: null,
    attachments: [],
  }) as unknown as MessageDetail;

describe("replyDraft", () => {
  it("replies to the sender", () => {
    const draft = replyDraft(detail(), "reply", "jane@example.com");
    expect(draft.to.map((a) => a.address)).toEqual(["bob@example.com"]);
    expect(draft.cc).toEqual([]);
    expect(draft.subject).toBe("Re: Plans");
    expect(draft.text).toContain("> Line one\n> Line two");
  });

  it("reply all excludes the account itself", () => {
    const draft = replyDraft(detail(), "replyAll", "JANE@example.com");
    expect(draft.to.map((a) => a.address)).toEqual(["bob@example.com"]);
    expect(draft.cc.map((a) => a.address)).toEqual(["carol@example.com", "dan@example.com"]);
  });

  it("does not stack Re: prefixes", () => {
    expect(replyDraft(detail({ subject: "RE: Plans" }), "reply", "jane@example.com").subject).toBe(
      "RE: Plans",
    );
  });

  it("replying to my own sent message goes to its recipients", () => {
    const draft = replyDraft(
      detail({ from: [{ name: "Jane", address: "jane@example.com" }] }),
      "reply",
      "jane@example.com",
    );
    expect(draft.to.map((a) => a.address)).toEqual(["carol@example.com"]);
  });

  it("forward has no recipients and inlines the original", () => {
    const draft = replyDraft(detail(), "forward", "jane@example.com");
    expect(draft.to).toEqual([]);
    expect(draft.subject).toBe("Fwd: Plans");
    expect(draft.text).toContain("From: Bob <bob@example.com>");
  });
});

describe("threadingHeaders", () => {
  it("appends the original id to its references", () => {
    expect(threadingHeaders({ messageIdHeader: "<a@x>", references: ["<r@x>"] })).toEqual({
      inReplyTo: "<a@x>",
      references: ["<r@x>", "<a@x>"],
    });
  });
});

describe("parseAddressList", () => {
  it("parses names, quotes and reports invalid entries", () => {
    expect(parseAddressList('"Doe, Jane" <jane@example.com>; bob@example.com, bob@')).toEqual({
      addresses: [
        { name: "Doe, Jane", address: "jane@example.com" },
        { name: "", address: "bob@example.com" },
      ],
      invalid: ["bob@"],
    });
  });

  it("reads back names that hold separators or brackets", () => {
    const recipients = [
      { name: "Doe; Jane", address: "jane@example.com" },
      { name: "Support <Tier 2>", address: "support@example.com" },
      { name: 'Jane "JD" Doe', address: "jd@example.com" },
      { name: "", address: "bob@example.com" },
    ];
    expect(parseAddressList(formatAddressInput(recipients))).toEqual({
      addresses: [
        recipients[0],
        recipients[1],
        { name: "Jane 'JD' Doe", address: "jd@example.com" },
        recipients[3],
      ],
      invalid: [],
    });
  });
});
