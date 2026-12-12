import { describe, expect, it } from "vitest";
import { makeSnippet, parseMessage } from "../src/mail/parseMessage.ts";

describe("parseMessage", () => {
  it("prefers the html part for snippets and drops styles", () => {
    expect(
      makeSnippet(
        "TITLE [https://x]",
        "<style>p{}</style><h2>Title</h2><p>Hi&nbsp;there &amp; you</p>",
      ),
    ).toBe("Title Hi there & you");
  });

  it("inlines cid images as data URIs and lists attachments", async () => {
    const source = [
      "From: a@example.com",
      "To: b@example.com",
      "Subject: Pic",
      'Content-Type: multipart/related; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<p>Look <img src="cid:logo@x"></p>',
      "--b1",
      "Content-Type: image/png",
      "Content-ID: <logo@x>",
      "Content-Transfer-Encoding: base64",
      "",
      "iVBORw0KGgo=",
      "--b1--",
      "",
    ].join("\r\n");
    const parsed = await parseMessage(new TextEncoder().encode(source));
    expect(parsed.body.html).toContain("data:image/png;base64,");
    expect(parsed.body.attachments[0]).toMatchObject({ contentType: "image/png", inline: true });
    expect(parsed.snippet).toBe("Look");
  });
});
