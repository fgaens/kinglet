import { simpleParser } from "mailparser";
import { describe, expect, it } from "vitest";
import { buildMime } from "../src/mail/compose/buildMime.ts";

const decode = (raw: Uint8Array) => new TextDecoder().decode(raw);

describe("buildMime", () => {
  it("builds headers, threading and an envelope with Bcc only in the envelope", async () => {
    const mime = await buildMime({
      from: { name: "Jane Doe", address: "jane@example.com" },
      to: [{ name: "Bob", address: "bob@example.com" }],
      cc: [{ name: "", address: "carol@example.com" }],
      bcc: [{ name: "", address: "hidden@example.com" }],
      subject: "Re: Plans",
      text: "Sounds good",
      html: "<p>Sounds good</p>",
      inReplyTo: "<a@x>",
      references: ["<r@x>", "<a@x>"],
    });
    const raw = decode(mime.raw);
    expect(mime.messageIdHeader).toMatch(/^<[0-9a-f-]+@example\.com>$/);
    expect(raw).toContain(`Message-ID: ${mime.messageIdHeader}`);
    expect(raw).toContain("From: Jane Doe <jane@example.com>");
    expect(raw).toContain("In-Reply-To: <a@x>");
    expect(raw).toContain("References: <r@x> <a@x>");
    expect(raw).not.toMatch(/^Bcc:/im);
    expect(raw).not.toContain("hidden@example.com");
    expect(mime.envelope).toEqual({
      from: "jane@example.com",
      to: ["bob@example.com", "carol@example.com", "hidden@example.com"],
    });
  });

  it("encodes non-ascii subjects and bodies", async () => {
    const mime = await buildMime({
      from: { name: "", address: "jane@example.com" },
      to: [{ name: "", address: "bob@example.com" }],
      cc: [],
      bcc: [],
      subject: "Café ☕",
      text: "Één ding",
      html: "<p>Één ding</p>",
      inReplyTo: null,
      references: [],
    });
    const raw = decode(mime.raw);
    expect(raw).toMatch(/Subject: =\?UTF-8\?/);
    expect(raw).not.toContain("In-Reply-To");
  });

  it("builds multipart/alternative with the text and html parts", async () => {
    const mime = await buildMime({
      from: { name: "Jane Doe", address: "jane@example.com" },
      to: [{ name: "", address: "bob@example.com" }],
      cc: [],
      bcc: [],
      subject: "Agenda",
      text: "- **budget**",
      html: "<ul><li><strong>budget</strong></li></ul>",
      inReplyTo: null,
      references: [],
    });
    const raw = decode(mime.raw);
    expect(raw).toMatch(/^Content-Type: multipart\/alternative;/im);
    expect(raw).toMatch(/^Content-Type: text\/plain; charset=utf-8/im);
    expect(raw).toMatch(/^Content-Type: text\/html; charset=utf-8/im);
    expect(raw.indexOf("text/plain")).toBeLessThan(raw.indexOf("text/html"));
    const parsed = await simpleParser(Buffer.from(mime.raw));
    expect(parsed.text?.trim()).toBe("- **budget**");
    expect(parsed.html).toBe("<ul><li><strong>budget</strong></li></ul>");
  });

  it("uses the Message-ID it is given, so it can be stored before SMTP", async () => {
    const messageIdHeader = "<6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b@example.com>";
    const mime = await buildMime({
      from: { name: "Jane", address: "jane@example.com" },
      to: [{ name: "", address: "bob@example.com" }],
      cc: [],
      bcc: [],
      subject: "Lunch?",
      text: "Noon?",
      html: "<p>Noon?</p>",
      inReplyTo: null,
      references: [],
      messageIdHeader,
    });
    expect(mime.messageIdHeader).toBe(messageIdHeader);
    expect(decode(mime.raw)).toContain(`Message-ID: ${messageIdHeader}`);
  });
});
