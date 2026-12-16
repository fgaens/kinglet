## Context

`MailComposer.send` already tracks `followUpDays`; `send_email` does not pass it on. A check every
60 seconds and after each sync marks a follow-up as replied when any message outside Sent and Drafts
refers to it, whatever its date. Only the inbox syncs until a folder is opened, so `search_messages`
finds nothing in an unopened Sent folder.

## Goals / Non-Goals

**Goals:** Waiting is the one place that knows which requests are open, so rules need no state of
their own.

**Non-Goals:** changing how replies are recognised for mail sent from Kinglet.

## Decisions

### `added_at` bounds which replies count

A nullable column on `follow_ups`. `NULL`, for every entry created by sending, keeps today's rule
that any reply counts. `add_to_waiting` sets it, and the reply check then requires
`messages.date > added_at`. Without this an interim answer that is already in the mailbox would
remove the entry at the next check.

### Names follow the interface

The tools say "waiting" because the sidebar does, and mirror `list_reply_later`,
`add_to_reply_later` and `remove_from_reply_later`. Removing uses the existing `dismiss`.

### Syncing on search lives in the tool

The tool calls `MailSync.openMailbox` and waits until the folder's first sync is stored, with a 30
second limit. The client already opens folders itself, so `MailStore.searchMessages` stays a plain
query. A folder's first sync holds its newest 500 messages; loading further back is part of
`add-mail-rules`.

## Risks / Trade-offs

- [A sender's clock is wrong and the reply looks older than `added_at`] → the entry stays and
  becomes due, which errs towards reminding.

## Migration Plan

One nullable column. Existing entries keep `NULL` and behave as before.
