## Context

Builds on `mail-accounts`/`mail-sync`. Agents (next changes) will call the same service methods
(`MailActions`, `MailComposer`) through MCP tools, so actions live in services, not in RPC handlers.

## Goals / Non-Goals

**Goals:** one MIME build used for both SMTP and the Sent copy; local state updated before the
next sync so clients react instantly.

**Non-Goals:** offline queue — actions need the server reachable and fail visibly otherwise.

## Decisions

### MIME built once with nodemailer's `MailComposer`

`buildMime(draft)` returns raw bytes and the generated Message-ID. SMTP sends those bytes
(`envelope` from the recipient lists, so Bcc never appears in headers) and IMAP `APPEND`s the same
bytes to Sent. Alternative — letting `sendMail` build it and re-building for Sent — risks two
different Message-IDs.

### Adapter additions

`MailProviderAdapter.send(target, envelope, raw)` (SMTP via nodemailer transport, verified
credentials reused) and `MailConnection.move | expunge | append`. imapflow's `messageMove` uses
`MOVE` when available and falls back to copy+expunge itself.

### Sent copy policy

A `storesSentCopy` flag on the preset table (`gmail`, `outlook` true). Custom IMAP defaults to
appending; duplicates on servers that also store are less harmful than missing sent mail.

### Reply composition is pure and shared

`packages/contracts/src/replies.ts` derives reply/reply-all/forward drafts (recipients, subject
prefixes, quoting, threading headers) from a `MessageDetail` and the account address. The web uses
it to prefill; the server re-derives threading headers from the original message id so clients
cannot forge them, and agents will use the same function.

### Local-first action application

`MailActions` resolves messages → (account, mailbox, uids), groups by mailbox, applies on IMAP,
then updates SQLite (flags, or deleting moved rows) and publishes events. The destination folder
syncs on the next pass (triggered immediately) to pick up new UIDs.

## Risks / Trade-offs

- [SMTP succeeds but Sent append fails] → report success with a warning in logs; the user's mail
  went out, which is what matters.
- [Provider-specific trash semantics (Gmail labels)] → Gmail IMAP treats move-to-Trash as delete,
  which is the intended behaviour.
