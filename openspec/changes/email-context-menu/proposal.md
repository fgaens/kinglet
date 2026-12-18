## Why

Every action on a message needs the message to be open first: the toolbar and the shortcuts act on
the selected message, and selecting a message marks it read. Triaging a list (archive this, snooze
that, flag the next one) therefore costs a click per message and reads mail the user did not want
to read. A right-click menu on a message row is the place mail users expect these actions.

## What Changes

- A context menu on every message row, opened with a right-click, the ContextMenu key or
  Shift+F10. It acts on the clicked message without selecting it, opening it or marking it read.
- Items, grouped: Reply, Reply all, Forward, Draft reply with AI · Mark read/unread, Flag/Unflag ·
  Archive, Snooze ▸, Add to/Remove from Reply later, Mute/Unmute conversation, Notify me about
  replies · Move to folder ▸, Mark as junk · Move sender to ▸, Notifications from sender ▸, Search for
  sender, Copy sender address · Delete. Each item shows its shortcut where one exists.
- Items that depend on the view: Unsnooze in Snoozed, Discard AI draft in Reply later, Delete
  permanently in Trash, Not junk in Junk, Show in folder in search results.
- New in the client: moving a message to any folder of its account, and marking it as junk or not
  junk. The server already supports both through `messages.move`.
- "Draft reply with AI" adds the conversation to Reply later and starts an AI draft for it with the
  default agent.
- `messages.get` accepts `markSeen: false`, so Reply, Reply all and Forward from the menu can load
  the message body without marking it read.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-actions`: the message context menu, its view-dependent items, moving to a folder and junk.

## Non-goals

- Acting on several messages at once: the list has no multi-select yet.
- Unsubscribe from the menu: the unsubscribe link is only known once the message is loaded.
- Running a mail rule on one message: rules run on folders.
- Print and View source.
- A menu on Waiting rows: they are reminders for sent mail, with their own Follow up and Dismiss
  buttons.
- New keyboard shortcuts for the items that have none.
- A native Electron menu: the menu is the same React menu in the browser and the desktop app.

## Impact

- `packages/contracts`: optional `markSeen` on the `messages.get` payload.
- `apps/server`: `rpc/handlers.ts` passes `markSeen` to `MailSync.getDetail`.
- `apps/web`: `hooks/useMessageActions.ts` acts on a given message instead of only the selected
  one; a new `components/mail/MessageContextMenu.tsx` built on Base UI `ContextMenu`; the menu on
  `MessageRow` (message list, search, Paper Trail) and on the Feed cards; folder and junk items.
- No database or desktop changes.
