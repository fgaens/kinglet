## 1. Markdown package

- [x] 1.1 `packages/markdown` (`@kinglet/markdown`) with markdown-it: `renderMarkdown` and `markdownEmailHtml` (raw HTML off, safe links, no images, inline styles)
- [x] 1.2 Tests: headings, lists, links, code, blockquote, tables, raw HTML escaped, `javascript:` links dropped, images not rendered

## 2. Server

- [x] 2.1 `buildMime` takes `html`; test `multipart/alternative` with `text/plain` and `text/html`
- [x] 2.2 `MailComposer` sends the Markdown source as text and the rendered HTML; test the sent message and Sent copy contain both parts
- [x] 2.3 `send_email` MCP tool description says the text is Markdown

## 3. Web

- [x] 3.1 Compose dialog Write / Preview toggle rendering through `HtmlBody`

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` pass
- [x] 4.2 Run the app against fictional data and screenshot Write and Preview
