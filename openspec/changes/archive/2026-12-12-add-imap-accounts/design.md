## Context

Builds on `server-runtime` (SQLite, RPC) and `app-shell`. Specs: `mail-accounts`, `mail-sync`,
`mail-reading` in this change.

## Goals / Non-Goals

**Goals:**
- A mail provider boundary that later adapters (Gmail API, Microsoft Graph) can implement without
  touching sync, storage or clients.
- Local-first reads: the list and reader never wait on IMAP for already-synced data.

**Non-Goals:**
- Offline mutation queue (mutations arrive with compose/send).

## Decisions

### Adapter boundary

```
MailSync ──uses──▶ MailProviderRegistry ──by account.provider.kind──▶ ImapAdapter
   │                                                                     │
   ▼                                                                     ▼
MailStore (SQLite)                                          imapflow connection (scoped)
```

`MailProviderAdapter.connect(account, secret)` returns a scoped `MailConnection` with
`listFolders`, `folderStatus`, `fetchHeaders`, `fetchFlags`, `fetchSource`, `setFlags` and
`watch` (a stream of "something changed" signals, IMAP IDLE for the inbox). Sync logic speaks only
this interface, so it is tested with an in-memory fake. Errors are one tagged `MailProviderError`
with `reason: "unreachable" | "auth" | "protocol"`.

Gmail and Outlook use the same IMAP adapter in this change (app passwords); OAuth arrives later as
an authentication method of the same adapter (XOAUTH2), which keeps one code path for all
providers. A native Gmail API or Graph adapter remains possible behind the same interface.

### Presets live in contracts

Provider presets (hosts, ports, security, password hint) are data in `packages/contracts` so the
web dialog and the server validate against the same table.

### Secrets: files under `NAI_HOME/secrets`, mode 0600

T3 Code abstracts secret providers; nai starts with one file-backed `SecretStore` (directory 0700,
files 0600, named by account id). An OS-keychain backend can implement the same service later.
Secrets never cross the RPC boundary.

### Identity and storage

- `accounts(id, provider_kind, preset, email, display_name, config_json, sync_state_json, created_at)`
- `mailboxes(id, account_id, path, name, role, delimiter, uid_validity, uid_next, unread, total,
  synced_window, last_synced_at)`; unique `(account_id, path)`
- `messages(id, account_id, mailbox_id, uid, message_id, subject, from_json, to_json, cc_json,
  date, flags_json, size, has_attachments, snippet, in_reply_to, refs)`; unique `(mailbox_id, uid)`
- `message_bodies(message_id, text, html, attachments_json, fetched_at)`

Ids are app-generated UUIDs; IMAP UIDs are refs scoped by mailbox and UIDVALIDITY.

### Sync loop

One supervised fiber per account (`FiberMap` keyed by account id):

1. Connect; list folders; upsert/delete mailboxes.
2. For the inbox and every folder with a `synced_window`: compare UIDVALIDITY (reset on change);
   fetch headers for UIDs above the highest stored one (initially the newest 500 by sequence);
   refresh flags for the stored window and delete UIDs no longer present.
3. Prefetch bodies of the newest 50 inbox messages (gives snippets and agent context).
4. Wait for the first of: IDLE signal on the inbox, a manual trigger, or 5 minutes; repeat.
   Failures set `error` status and retry with exponential backoff capped at 5 minutes.

Paging older messages (`messages.loadOlder`) and opening a folder go through the same connection
by sending commands to the account's worker queue, so one account never has two writers.

### Client updates: invalidation events

A `MailEvents` PubSub emits `accounts`, `mailboxes(accountId)` and `messages(mailboxId)`
invalidations. The `mail.events` stream RPC forwards them; the web client maps them to
`Reactivity` keys so the matching `AtomRpc` queries refetch. Payloads stay small, and lists are
re-read from SQLite (fast, local), which avoids a client-side merge model for now.

### Reader safety

DOMPurify sanitizes on the client; the result is rendered in `<iframe sandbox="allow-same-origin
allow-popups allow-popups-to-escape-sandbox">` (no `allow-scripts`) with a CSP meta tag
`default-src 'none'; style-src 'unsafe-inline'; img-src data: cid:` — remote hosts are added to
`img-src`/`style-src`/`font-src` only after "Load remote content". Defense in depth: the
sanitizer also strips `src` of remote resources until allowed.

## Risks / Trade-offs

- [Providers throttle aggressive IMAP clients] → one connection per account plus one IDLE
  connection, 500-message window, flag refresh only on synced windows.
- [Refetching whole lists on every invalidation] → fine for local SQLite with paged queries; switch
  to delta streams if lists grow slow.
- [File-based secrets are weaker than the OS keychain] → 0600 permissions; keychain backend later.
- [Gmail and Outlook increasingly reject app passwords] → OAuth sign-in is the next mail change.
