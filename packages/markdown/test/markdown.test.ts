import { describe, expect, it } from "vitest";
import { markdownEmailHtml, renderMarkdown, renderPlainMarkdown } from "../src/index.ts";

describe("renderMarkdown", () => {
  it("renders headings, emphasis and lists", () => {
    const html = renderMarkdown(
      "# Plan\n\n**Bold** and _soft_\n\n- one\n- two\n\n1. first\n2. second",
    );
    expect(html).toContain("<h1>Plan</h1>");
    expect(html).toContain("<strong>Bold</strong> and <em>soft</em>");
    expect(html).toContain("<ul>\n<li>one</li>\n<li>two</li>\n</ul>");
    expect(html).toContain("<ol>\n<li>first</li>\n<li>second</li>\n</ol>");
  });

  it("keeps single line breaks", () => {
    expect(renderMarkdown("Thanks,\nJane Doe")).toBe("<p>Thanks,<br>\nJane Doe</p>\n");
  });

  it("renders http, https and mailto links and linkifies bare urls", () => {
    const html = renderMarkdown(
      "[docs](https://example.com/docs) [old](http://example.com) [mail](mailto:jane@example.com)\nsee https://example.org and jane@example.com",
    );
    expect(html).toContain('<a href="https://example.com/docs">docs</a>');
    expect(html).toContain('<a href="http://example.com">old</a>');
    expect(html).toContain('<a href="mailto:jane@example.com">mail</a>');
    expect(html).toContain('<a href="https://example.org">https://example.org</a>');
    expect(html).toContain('<a href="mailto:jane@example.com">jane@example.com</a>');
  });

  it("drops javascript, data and relative links", () => {
    const html = renderMarkdown(
      "[a](javascript:alert(1)) [b](JAVASCRIPT:alert(1)) [c](data:text/html,x) [d](/local) <javascript:alert(1)>",
    );
    expect(html).not.toContain("<a");
    expect(html).not.toMatch(/href=/);
    expect(html).toContain("[a](javascript:alert(1))");
  });

  it("escapes raw html", () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\nHi <b onclick="x()">there</b>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<b ");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;b onclick=&quot;x()&quot;&gt;there&lt;/b&gt;");
  });

  it("does not render images", () => {
    const html = renderMarkdown("![pixel](https://tracker.example/p.gif)");
    expect(html).not.toContain("<img");
  });

  it("styles inline code and code blocks", () => {
    const html = renderMarkdown("Run `pnpm test`\n\n```ts\nconst a = 1 < 2;\n```\n\n    indented");
    expect(html).toMatch(/<code style="[^"]*monospace[^"]*">pnpm test<\/code>/);
    expect(html).toMatch(
      /<pre style="[^"]*white-space:pre-wrap"><code class="language-ts">const a = 1 &lt; 2;\n<\/code><\/pre>/,
    );
    expect(html).toMatch(/<pre style="[^"]*"><code>indented\n<\/code><\/pre>/);
  });

  it("renders quoted replies as a styled blockquote", () => {
    const html = renderMarkdown("Sounds good\n\nOn Mon, Bob wrote:\n> See you at noon\n> Bob");
    expect(html).toMatch(
      /<blockquote style="[^"]*border-left[^"]*">\n<p>See you at noon<br>\nBob<\/p>\n<\/blockquote>/,
    );
  });

  it("renders tables with bordered cells and keeps alignment", () => {
    const html = renderMarkdown("| Item | Cost |\n| :--- | ---: |\n| Tea | 3 |");
    expect(html).toContain('<table style="border-collapse:collapse">');
    expect(html).toMatch(/<th style="text-align:left;border:1px solid [^"]+">Item<\/th>/);
    expect(html).toMatch(/<td style="text-align:right;border:1px solid [^"]+">3<\/td>/);
  });

  it("renders the same output on repeated calls", () => {
    const source = "| a |\n| - |\n| b |\n\n> quote";
    expect(renderMarkdown(source)).toBe(renderMarkdown(source));
  });
});

describe("markdownEmailHtml", () => {
  it("wraps the fragment in a minimal document without external resources", () => {
    const html = markdownEmailHtml("Hello **Jane**");
    expect(html).toMatch(/^<!doctype html><html><head><meta charset="utf-8">/);
    expect(html).toContain("<p>Hello <strong>Jane</strong></p>");
    expect(html).not.toMatch(/<link|<script|<style|src=/);
  });
});

describe("renderPlainMarkdown", () => {
  it("renders without inline styles so the page can theme it", () => {
    const html = renderPlainMarkdown("**Done**\n\n- `a`\n\n> quote\n\n| a |\n| - |\n| b |");
    expect(html).toContain("<strong>Done</strong>");
    expect(html).toContain("<code>a</code>");
    expect(html).not.toContain("style=");
  });

  it("opens links in a new window and shows where they go", () => {
    expect(renderPlainMarkdown('[Your bank](https://example.org/x "Safe")')).toContain(
      '<a href="https://example.org/x" title="https://example.org/x" target="_blank" rel="noopener noreferrer">Your bank</a>',
    );
  });

  it("renders no images, raw html or unsafe links", () => {
    const html = renderPlainMarkdown(
      "![p](https://tracker.example/p.gif)\n\n<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1))",
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain('javascript:alert(1)"');
  });
});
