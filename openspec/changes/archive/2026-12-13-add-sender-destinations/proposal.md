## Why

The Screener decides whether a sender's mail is wanted, but everything that is wanted still lands in
one inbox: a friend's question sits between a newsletter and a shipping notice. HEY splits wanted
mail per sender into the Imbox (people and what needs attention), The Feed (newsletters and updates
to browse) and the Paper Trail (receipts and notifications to keep). Kinglet works over plain IMAP,
so destinations are a local layer on the sender model the Screener introduced: nothing is moved or
deleted on the server.

## What Changes

- A destination per normalized sender address: `imbox`, `feed` or `paperTrail`, stored on the
  sender row; senders without one go to the Imbox. Works whether the Screener is on or off.
- The unified "All inboxes" becomes the **Imbox**: inbox mail from Imbox senders only. Each
  account's Inbox keeps showing everything in the folder.
- Sidebar entries **The Feed** and **Paper Trail** with unread counts. The Feed is a wide reading
  view (newest first, longer previews, messages open inline, "Mark all as read"). Paper Trail
  bundles mail per sender (count, latest subject and date; expand to the messages).
- Choosing destinations: in the Screener, Allow becomes Allow to Imbox / The Feed / Paper Trail,
  preselected from the AI category; batch actions follow the same mapping. From any message, "Move
  sender to …" (reader toolbar and `d`) applies to all past and future mail of the sender.
- AI: the assistant can suggest categories for existing senders without a destination, reusing the
  Screener's suggestions and `OneShotTurns`; the user reviews and applies them, nothing is applied
  automatically.
- MCP tools `list_senders` (by destination or search) and `set_sender_destination` (approval
  required).
- New-mail notifications only for Imbox senders; triage only looks at Imbox mail.
- Settings section "Destinations": counts per destination and a searchable sender list where the
  destination and, while the Screener is on, the screening decision can be changed.

## Capabilities

### New Capabilities

- `sender-destinations`: destinations per sender, the Imbox / The Feed / Paper Trail views, moving
  a sender, suggestions for existing senders and the Destinations settings section.

### Modified Capabilities

- `screener`: Allow with a destination; batch actions per destination; screener hiding applies to
  the Imbox, The Feed and Paper Trail.
- `mail-reading`: "All inboxes" becomes the Imbox.
- `notifications`: new-mail notifications only for Imbox senders.
- `mail-triage`: triage runs on Imbox mail and its bar shows in the Imbox.
- `mail-mcp`: sender tools.
- `settings`: a Destinations section.

## Non-goals

- Moving mail between IMAP folders for a destination, server-side rules or deleting mail.
- Destinations per account or per conversation; Reply Later, Set Aside, Focus & Reply.
- Per-contact notification settings and contact notes (next features; the sender row stays the
  place for them).
- A right-click context menu on message rows.
- Applying AI suggestions without the user.

## Impact

- `packages/contracts`: `senders.ts` (destination, sender info, bundles, summary), new message list
  scopes `destination` and `sender`, `screener.decide` takes an optional destination, RPCs
  `senders.*` and `messages.markAllRead`, `MailEvent` `SendersChanged`.
- `apps/server`: migration `0012_sender_destinations` (rebuilds `senders` with a nullable decision
  plus `destination`, `destination_at`), `SenderStore` queries, `MailStore` scope filters,
  `MailScreener.decide` with destination, `SenderDestinations` service, suggestion run for existing
  senders, Notifier and triage filters, MCP tools.
- `apps/web`: sidebar entries, `FeedView`, `PaperTrailView`, "Move sender to" menu and shortcut,
  Screener allow menu, Destinations settings section.
