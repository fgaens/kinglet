## Why

Assistant conversations hold useful results (inbox summaries, drafts, decisions), but they stay
inside nai. Exporting a conversation as Markdown lets the user keep it in notes or share it.

## What Changes

- The conversation header gets "Copy as Markdown" and "Download as Markdown".
- The Markdown holds the title, the agent, the start date, token and cost totals, and the
  messages in order; tool calls, approvals, questions and notices appear as short lines.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `assistant-threads`: export a conversation as Markdown.

## Impact

- Contracts: `threadToMarkdown`, `exportFileName`.
- Web: two header buttons. No server change.
