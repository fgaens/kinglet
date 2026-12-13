## Context

The Screener (`add-screener`) added `messages.sender` (normalized first From address), a global
`senders` table keyed on that address with `decision` (NOT NULL), `source` and an AI suggestion
(`suggestion_category` etc.), and `SenderStore` / `MailScreener`. Inbox list scopes are `mailbox`,
`allInboxes` and `snoozed`; the Screener hides non-allowed senders from inbox scopes while on.

## Goals / Non-Goals

**Goals:** route wanted mail per sender into three local views, reversible at any time, with the
sender row reusable for later per-contact settings (notifications, notes, Reply Later).

**Non-Goals:** IMAP folder moves, per-account destinations, automatic AI routing.

## Decisions

### Sender row without a decision

A destination must be storable while the Screener is off and for senders the Screener never saw.
Migration `0012_sender_destinations` rebuilds `senders` (SQLite cannot drop NOT NULL) with
`decision`, `decided_at` and `source` nullable and new columns `destination` (NULL = Imbox) and
`destination_at`. Existing rows are copied unchanged. A NULL decision means "not screened": the
Screener treats it like a missing row (grandfathering, automatic decisions and pending all apply),
and an existing destination is kept when a decision is added. Later per-contact settings become
further nullable columns on the same row.

Alternative considered: a separate `sender_destinations` table. Rejected: every later per-contact
feature would add another table keyed on the same address, and listing senders would need more
joins.

### Destination is evaluated at read time

Message lists filter by `coalesce((SELECT destination FROM senders WHERE address = m.sender),
'imbox')`; mail without a sender address belongs to the Imbox. Changing a sender's destination
therefore applies to past and future mail at once, with no per-message state and no IMAP traffic.

### Scopes

- `allInboxes` keeps its tag (clients and notifications use it) and becomes the Imbox: inbox
  mailboxes, destination `imbox`.
- `destination {feed | paperTrail}`: inbox mailboxes, that destination.
- `sender {address}`: inbox mailboxes, that sender (Paper Trail bundle expansion).
- `mailbox` stays raw: a per-account Inbox lists all of its mail regardless of destination, so
  nothing is ever invisible.

Screener hiding (non-allowed senders while on) and the snooze filter apply to all inbox scopes.
`hasMoreRemote` for the new scopes compares inbox totals with local inbox mail, like `allInboxes`,
and "load older" loads older inbox mail.

### Summary and bundles

`senders.summary` returns per destination the number of senders and the unread count of visible
inbox mail (the sidebar counts). `senders.bundles {destination}` groups visible inbox mail of a
destination per sender with count, unread, latest subject/date, newest first.

### Choosing destinations

- `senders.setDestination {addresses, destination}` upserts rows (decision untouched) and publishes
  `SendersChanged`, which clients map to the screener, mailboxes and all message-list keys.
- `screener.decide` takes an optional destination; allowing with one sets it in the same call.
- Category mapping (`destinationForCategory`): person → imbox, newsletter → feed, transactional and
  notification → paperTrail, outreach → none (the Screener suggests Deny). The Screener preselects
  it on Allow and batch actions are "Allow all people" (Imbox), "Allow all newsletters" (The Feed),
  "Allow all receipts and notifications" (Paper Trail), "Deny all cold outreach".

### Suggestions for existing senders

`senders.suggest {provider}` runs the same category prompt and parser through `OneShotTurns` for up
to 30 senders without a destination, without a suggestion, not denied and with inbox mail; it
creates rows with a NULL decision where needed and stores only the suggestion. A sender shows a
proposal when it has no destination and its category maps to The Feed or Paper Trail. The user
applies proposals one by one or all at once in Settings → Destinations.

### Behaviour per destination

`Notifier` drops new mail from senders whose destination is not `imbox`. Triage selects only Imbox
mail (`untriagedInbox` adds the destination filter) and its bar shows in the Imbox only. Snooze,
mute and follow-ups are unchanged and work from every view.

### Web

- Sidebar: Imbox, The Feed, Paper Trail (unread counts from `senders.summary`), then Snoozed,
  Waiting, Screener.
- The Feed renders in the list pane widened over the reader (the shell gets a `wide` flag): cards
  with four-line previews; selecting a card expands it inline with the message toolbar and body.
  "Mark all as read" calls `messages.markAllRead {scope}`.
- Paper Trail renders bundles in the list pane; expanding one lists the sender's messages, which
  open in the reader.
- "Move sender to" is a toolbar menu in the reader (and the Feed card) and opens with `d`.
- Settings → Destinations: counts, Suggest, Apply all, and a searchable list with a destination
  picker and, while the Screener is on, an Allow / Deny choice per sender.

## Risks / Trade-offs

- [Correlated subquery per message for the destination] → `senders.address` is the primary key;
  lists are bounded by `limit`.
- [Feed mail still in each account's Inbox] → intended: the raw folder view is the safety net.
- [Table rebuild on existing databases] → covered by a migration test that starts from a database
  at `0011` with Screener data.
