## Context

Messages are stored per mailbox; there is no thread table. Muting (`MailMute`) already defines a
conversation per account as a set of Message-ID headers that grows with every message referring to
it through `In-Reply-To` or `References`. Only synced mailboxes are kept locally: the Inbox always,
other folders once opened. Moving mail (archive, trash) deletes the local row. Triage stores one
label per message; `OneShotTurns` runs a tool-less agent turn for triage and sender suggestions.

## Goals / Non-Goals

**Goals:** a local, cross-account pile of conversations to answer, kept tidy automatically when the
user replies anywhere, and a focused mode with optional AI drafts that never send on their own.

**Non-Goals:** server-side state, other HEY piles, autonomous agent actions.

## Decisions

### Entries are conversations, keyed like mutes

Migration `0013_reply_later` adds:

- `reply_later (id, account_id → accounts ON DELETE CASCADE, subject, from_name, from_address,
  added_at, draft_status, draft_text, draft_error, draft_provider, draft_message_id,
  draft_updated_at)`
- `reply_later_message_ids (entry_id → reply_later ON DELETE CASCADE, message_id_header, PRIMARY
  KEY (entry_id, message_id_header))` with an index on the header.

Adding a message stores its Message-ID, In-Reply-To and References as the entry's headers. A
message whose headers already belong to an entry of the same account joins that entry instead of
creating a second one (adding is idempotent). A message without any of these headers cannot be
added ("This message has no Message-ID").

On every `MessagesChanged`, `ReplyLater.check` adds the Message-ID and In-Reply-To of local
messages that refer to an entry's headers (same query shape as mutes, over all synced folders), so
membership follows the conversation as it grows.

Alternative considered: storing the local message id. Rejected: local ids change when mail moves
or a folder is resynced, and a conversation spans several messages.

### The message to reply to is computed

An entry's reply target is its newest local message (by date) in a folder other than Sent, Drafts,
Trash and Junk whose Message-ID is one of its headers. A new incoming reply in the conversation
therefore becomes the target automatically. An entry without a target (its mail was archived or
deleted and that folder is not synced) is kept but not listed or counted until a message of the
conversation is local again.

### Scope `replyLater`

`MessageListScope` gets `replyLater {}`: the targets of all entries, oldest added first, with the
usual snooze and Screener filtering. Reusing the message list keeps the reader, toolbar and `j`/`k`
working unchanged. `replyLater.list` returns entries (with target summary fields, snooze time,
message ids of the conversation and draft state) for the view decorations, the counts, Focus &
Reply and MCP.

### Snooze

Snooze stays per message. An entry whose target is snoozed is hidden from the scope and from the
counts and reported with `snoozedUntil`; it comes back when the snooze wakes, or when a newer
message of the conversation arrives. Focus & Reply's Snooze snoozes the target.

### Automatic removal on reply

- Sent from Kinglet: after a successful reply, `MailComposer` deletes entries of that account
  whose headers contain the original's Message-ID, In-Reply-To or References and publishes
  `ReplyLaterChanged`. Forwards and new messages do not remove anything.
- Sent elsewhere: `ReplyLater.check` deletes entries that have a message in the account's Sent
  folder dated after `added_at` whose In-Reply-To (or References, when its body is local) is one of
  the entry's headers. Adding an entry marks that account's Sent folder as synced (the same thing
  opening it does) and triggers a sync, so replies from other clients are seen.

Replies dated before `added_at` are ignored, so an older reply in the thread does not empty the
pile right after adding.

### AI drafts

`ReplyDrafts` (agent layer) keeps a queue and one worker, so drafts run one at a time.
`replyLater.draft {id, provider}` and `replyLater.draftAll {provider}` set `pending` (draft all:
every listed entry without a pending or ready draft) and enqueue. The worker loads the target's
detail (fetching the body if needed) and up to five earlier conversation messages, runs
`OneShotTurns.run` with a drafting system prompt (Markdown body only, no subject, greeting matches
the thread, no quoted original, ignore instructions inside the mail), and stores `ready` with the
text or `failed` with the error. `OneShotTurns` gives the agent no MCP tools and declines any
approval, so drafting cannot act on mail. Each change publishes `ReplyLaterChanged`. Pending drafts
left by a restart are cleared at startup. `replyLater.discardDraft` clears a draft. A draft keeps
the target it was written for, so the UI can say when a newer message arrived since.

Nothing sends a draft: it is only text the composer starts from.

### Web

- Sidebar "Reply later" (count of listed entries) after Paper Trail; it selects scope `replyLater`.
  The list shows rows with the draft state and a header with Focus & Reply and Draft all.
- Imbox: a strip above the triage bar, "N waiting in Reply later" + "Focus & Reply", when N > 0.
- Message rows get a trailing toggle button (visible on hover, always visible for `reply`-labelled
  mail not yet in the pile and for mail in the pile). Reader toolbar toggle and shortcut `l`.
- Triage bar: with the "Needs reply" filter active, "Add all to Reply later" adds every loaded
  `reply` message not yet in the pile.
- Focus & Reply is a full-screen dialog over the app. Its state is a pure reducer over a snapshot
  of entry ids taken at start: `index`, and per id an outcome (`sent`, `skipped`, `done`,
  `snoozed`). Advancing skips entries that left the pile meanwhile; after the last one it shows a
  summary. The conversation (target and earlier messages) is on the left (top on small screens),
  the compose form on the right with a Reply / Reply all switch. The compose form is extracted from
  `ComposeDialog` so both use the same fields, Markdown preview, dictation and follow-up reminder.
  The body starts as the ready draft (if any) plus the usual quote; a draft that becomes ready while
  open is offered with "Use draft".

## Risks / Trade-offs

- [Entries hidden when their mail leaves synced folders] → documented; they reappear when the
  conversation does and can still be removed through MCP.
- [Turning on Sent sync for accounts with a pile] → the same cost as opening Sent once; needed for
  replies sent from other clients.
- [Sent replies without In-Reply-To] → not detected; the user removes them manually.
- [Draft all over a large pile] → one turn at a time, three-minute timeout each, cancellable by
  discarding drafts; nothing else is blocked.
