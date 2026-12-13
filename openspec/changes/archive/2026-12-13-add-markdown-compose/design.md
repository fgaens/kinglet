## Context

`MailComposer.send` builds one MIME with nodemailer (`buildMime`) and reuses the bytes for SMTP and
the Sent copy. The compose dialog is a plain textarea. Received HTML mail is shown through
`sanitizeEmailHtml` (DOMPurify) in a sandboxed iframe (`HtmlBody`).

## Goals / Non-Goals

**Goals:** one renderer shared by server and web so the preview matches what is sent; HTML that
mail clients render well without external CSS; no way for draft text to inject HTML, scripts or
remote content.

**Non-Goals:** editor tooling, images, Markdown rendering of received mail.

## Decisions

### Shared package `@kinglet/markdown`

`renderMarkdown(source)` returns an HTML fragment; `markdownEmailHtml(source)` wraps it in a
minimal HTML document with a UTF-8 meta and a body font. It lives in its own workspace package so
`@kinglet/contracts` stays schema-only, and both the server (send) and web (preview) import it.

### markdown-it configuration

- `html: false`: tags in the source are escaped, never passed through.
- `linkify: true`: bare URLs and addresses become links, as mail users expect.
- `breaks: true`: single newlines become `<br>`, so plain-text habits (signatures, quoted
  replies) keep their lines.
- `validateLink` allows only `http:`, `https:` and `mailto:`; anything else (`javascript:`,
  `data:`, relative) is not turned into a link and stays as text.
- The `image` rule is disabled, so `![alt](url)` never produces a remote `<img>`.

Alternative: `marked` + a sanitizer on the server. Rejected: markdown-it's escaping and link
validation make server-side sanitizing unnecessary, and it is the most used CommonMark
implementation with built-in types.

### Inline styles

A core rule adds short inline styles to `blockquote`, `pre`, inline `code`, `table`, `th` and
`td` (merged with markdown-it's `text-align` on cells). No `<style>` blocks or classes, since
several clients drop them.

### MIME

`buildMime` gets `html` next to `text`; nodemailer emits `multipart/alternative` with
`text/plain` first. `MailComposer` passes the draft text unchanged as `text` and
`markdownEmailHtml(text)` as `html`. The Sent copy reuses the same bytes.

### Preview

The dialog toggles between the textarea and `HtmlBody` fed with `renderMarkdown(text)`, so the
preview goes through the same DOMPurify sanitizing and sandboxed iframe as received mail.

## Risks / Trade-offs

- [Quoted plain-text replies contain Markdown-like characters (`*`, `#`, `1.`)] → they may render
  as emphasis or lists inside the quote; the text part still has the original. Acceptable.
- [Bundle size] → markdown-it adds about 100 kB minified to the web bundle.
