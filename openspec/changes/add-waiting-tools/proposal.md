## Why

Waiting shows sent mail that got no answer, but only for mail the user sent from the compose dialog
with a reminder. Mail the assistant sends, and mail sent from another app, is never tracked. An agent
that follows up on requests also cannot see what is still open.

## What Changes

- `send_email` accepts `followUpDays` (1 to 30), and its approval shows the reminder.
- New MCP tools for Waiting, shaped like the Reply Later tools: `list_waiting`, `add_to_waiting` and
  `remove_from_waiting`.
- `add_to_waiting` takes any sent message, also one sent from another app, and only counts replies
  that come in after it was added. A request answered with "we will handle this within 30 days" can
  so be put back in Waiting.
- Searching a folder that Kinglet does not sync yet syncs it first, so an agent can find sent mail.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-follow-ups`: adding sent mail to Waiting after it was sent.
- `mail-mcp`: the reminder on `send_email`, the Waiting tools and searching an unsynced folder.

## Non-goals

- An "Add to Waiting" action in the client.
- Recognising a reply that does not refer to the sent message. An agent that reads such a reply
  removes the entry with `remove_from_waiting`.
- Sending the reminder itself.

## Impact

- `apps/server`: `agents/mcp/MailTools.ts`, `mail/MailFollowUps.ts`, `mail/MailStore.ts`,
  `mail/MailSync.ts` (open a folder and wait for it); a migration adding `follow_ups.added_at`.
- No contract or web changes: the Waiting view lists the new entries as it is.
