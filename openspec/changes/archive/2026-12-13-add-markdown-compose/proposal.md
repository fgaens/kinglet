## Why

Compose only sends plain text, so lists, links, code and quotes arrive as raw characters. Markdown
lets the user (and agents, which already write Markdown-ish text) format mail without a rich-text
editor, while recipients on text-only clients still get readable source.

## What Changes

- The draft body is Markdown. Sending builds `multipart/alternative` with the Markdown source as
  `text/plain` and the rendered Markdown as `text/html`.
- A shared renderer (`@kinglet/markdown`, markdown-it) with raw HTML disabled, links limited to
  `http`, `https` and `mailto`, no images, and minimal inline styles for blockquotes, code and
  tables.
- Compose dialog: Write / Preview toggle; the preview shows the same renderer output through the
  existing sanitized email view.
- Replies keep quoting the original as `> ` lines, which now render as a blockquote.
- Agent and MCP drafts are sent through the same path, so their text is treated as Markdown.
- The Sent copy is the same MIME, so it holds both parts.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-compose`: Markdown body, HTML alternative part and preview.

## Non-goals

- Rich-text (WYSIWYG) editing, toolbar buttons, keyboard formatting shortcuts.
- Images, inline attachments or remote assets in outgoing mail.
- Rendering received plain-text mail as Markdown.
- Server-side drafts or a per-message choice between plain text and Markdown.

## Impact

- New workspace package `packages/markdown` (`@kinglet/markdown`) depending on `markdown-it`,
  used by `apps/server` and `apps/web`.
- `buildMime` takes an `html` part next to `text`.
- `send_email` MCP tool description says the text is Markdown.
