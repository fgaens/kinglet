## Why

Triage already labels mail that needs a reply, but those messages stay mixed with everything else
in the Imbox and get answered one at a time, whenever the user happens to open them. HEY's Reply
Later pile collects conversations to answer, and Focus & Reply works through that pile in one
sitting. Kinglet runs on plain IMAP, so the pile is a local layer: nothing is moved, flagged or
deleted on the server.

## What Changes

- A **Reply Later** pile of conversations, stored locally per conversation with the time it was
  added, across all accounts. Add or remove from the reader toolbar, a message-list row action and
  the `l` shortcut.
- A conversation leaves the pile when the user removes it, marks it done, or replies: right away
  for replies sent from Kinglet, and after sync for replies that appear in the account's Sent
  folder (adding a conversation turns on Sent syncing for that account).
- Sidebar entry **Reply later** with a count; in the Imbox a compact strip with the number waiting
  and a button that starts Focus & Reply.
- Triage hook: messages labelled `reply` get a one-click "Add to Reply later" and the "Needs reply"
  filter offers "Add all to Reply later". The AI only suggests (the label); it never adds.
- **Focus & Reply**: a full-screen mode that walks the pile one conversation at a time with the
  conversation next to the existing Markdown reply composer (reply / reply all, quoting as today).
  Actions: Send (then next), Skip, Done without replying, Snooze, Exit; progress "3 of 8".
- **AI drafts**: draft one reply or "Draft all" in the background through `OneShotTurns` (no tools,
  approvals declined), with per-conversation status pending / ready / failed and overall progress.
  Drafts are editable and only ever sent by the user's Send.
- MCP tools `list_reply_later` (read-only), `add_to_reply_later` and `remove_from_reply_later`
  (approval required).
- A snoozed conversation stays in the pile but is hidden (and not counted) until it wakes.

## Capabilities

### New Capabilities

- `reply-later`: the pile, adding and removing, automatic removal on reply, the sidebar view and
  Imbox strip, Focus & Reply and AI drafts.

### Modified Capabilities

- `mail-triage`: "Add to Reply later" for `reply` labels and "Add all" in the Needs reply filter.
- `mail-mcp`: Reply Later tools.

## Non-goals

- Set Aside, Bubble Up or other HEY piles.
- Changing anything on the mail server for the pile (no IMAP flags or folders).
- Sending drafts without the user, or letting the drafting agent use tools.
- A drafting MCP tool for assistant threads; the assistant can already draft in a thread.
- Keyboard shortcuts inside Focus & Reply beyond Escape to exit.

## Impact

- `packages/contracts`: `replyLater.ts` (entry, draft state, inputs, error), scope `replyLater`,
  `MailEvent` `ReplyLaterChanged`, RPCs `replyLater.*`.
- `apps/server`: migration `0013_reply_later`, `MailStore` queries, `ReplyLater` service (add,
  remove, membership upkeep, removal on synced replies), removal on send in `MailComposer`,
  `ReplyDrafts` agent service with a drafting prompt, MCP tools.
- `apps/web`: sidebar entry and view, Imbox strip, row action, reader toolbar button and shortcut,
  triage "Add all", Focus & Reply overlay with a reusable compose form and draft controls.
