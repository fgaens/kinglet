## Why

An agent that cleans up a mailbox unsubscribes from lists and moves handled mail to Trash. No access
token can do either, and even Kinglet's own assistant has no tool to unsubscribe: only the reader and
the Screener can. Cleanup work therefore falls back to another mail tool.

## What Changes

- A new MCP tool `unsubscribe` unsubscribes from the sender of one message through the target
  Kinglet already reads from the mail's headers.
- A third access level, `cleanup` ("Clean up"): everything `triage` allows, plus moving mail to
  Trash and one-click unsubscribing.
- A `cleanup` token never removes mail for good and never sends mail, so an unsubscribe that needs
  an email is refused.
- The Agent access section offers the new level.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-access`: the level `cleanup` and what it allows.
- `mail-mcp`: the `unsubscribe` tool.
- `settings`: the Agent access section offers Clean up.

## Non-goals

- Letting an access token send mail, ask the user a question or empty Trash.
- An "unsubscribe and delete everything from this sender" action. An agent does that with a search,
  `unsubscribe` and `delete_messages`, which takes up to 100 messages per call.
- Finding unsubscribe links in the body of a message.

## Impact

- `packages/contracts`: `AccessLevel` gains `cleanup`, with label and hint.
- `apps/server`: `agents/mcp/MailTools.ts` (level check, `unsubscribe`), reusing `MailUnsubscribe`.
  No migration: `access_tokens.level` is TEXT.
- `apps/web`: `components/settings/AgentAccessSection.tsx`.
- `README.md`: the level table and the line "No token can send mail, delete it or move it to Trash".
