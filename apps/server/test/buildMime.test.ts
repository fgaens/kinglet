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
      inReplyTo: null,
      references: [],
    });
    const raw = decode(mime.raw);
    expect(raw).toMatch(/Subject: =\?UTF-8\?/);
    expect(raw).not.toContain("In-Reply-To");
  });
});
