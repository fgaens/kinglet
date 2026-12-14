import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, sanitizeEmailHtml } from "../src/lib/sanitizeEmail.ts";

const newsletter = `
  <style>@import url(https://fonts.example/x.css); .a{background:url(https://t.example/bg.png)}</style>
  <p onclick="steal()">Hi <a href="https://example.com">link</a></p>
  <img src="https://tracker.example/p.gif" width="1" height="1">
  <img src="data:image/png;base64,AAAA">
  <div style="background-image:url('https://t.example/a.png')">x</div>
  <script>alert(1)</script>
  <iframe src="https://evil.example"></iframe>
`;

describe("sanitizeEmailHtml", () => {
  it("strips scripts, handlers and frames", () => {
    const { html } = sanitizeEmailHtml(newsletter, false);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("<iframe");
  });

  it("blocks remote resources until allowed", () => {
    const blocked = sanitizeEmailHtml(newsletter, false);
    expect(blocked.html).not.toMatch(/\ssrc="https:\/\/tracker/);
    expect(blocked.html).not.toContain("url(https://");
    expect(blocked.html).not.toContain("url('https://");
    expect(blocked.html).toContain("data:image/png;base64,AAAA");
    expect(blocked.blockedRemote).toBeGreaterThanOrEqual(3);

    const allowed = sanitizeEmailHtml(newsletter, true);
    expect(allowed.html).toContain('src="https://tracker.example/p.gif"');
    expect(allowed.blockedRemote).toBe(0);
  });

  it("opens links in a new browsing context", () => {
    const { html } = sanitizeEmailHtml('<a href="https://example.com">x</a>', false);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("only lets the frame load remote images when allowed", () => {
    expect(contentSecurityPolicy(false)).toContain("img-src data:;");
    expect(contentSecurityPolicy(true)).toContain("img-src data: https:");
  });

  it("counts a stylesheet imported without url() as blocked remote content", () => {
    const html = '<style>@import "https://fonts.example/x.css"; p{color:red}</style><p>Hi</p>';
    const blocked = sanitizeEmailHtml(html, false);
    expect(blocked.blockedRemote).toBe(1);
    expect(blocked.html).not.toContain("fonts.example");
    expect(blocked.html).toContain("color:red");
    expect(sanitizeEmailHtml(html, true).html).toContain("fonts.example");
  });
});
