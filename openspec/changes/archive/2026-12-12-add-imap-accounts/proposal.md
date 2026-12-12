## Why

nai has a shell but no mail. Every AI feature needs real messages to work on, and IMAP is the one
protocol that reaches every provider the product targets: iCloud and Yahoo only offer IMAP, Gmail
and Outlook offer it next to their APIs, and Fastmail or self-hosted servers speak it natively.

## What Changes

- Add a mail account with a provider preset (iCloud, Gmail, Outlook, Yahoo, Fastmail) or custom
  IMAP/SMTP settings, authenticated with a password or app-specific password. The connection is
  verified before the account is saved.
- Store account passwords outside the database, readable only by the current user.
- A mail provider adapter boundary on the server; the first adapter speaks IMAP (SMTP settings are
  stored for the compose change).
- Background sync of folders and recent message headers into SQLite, with live updates pushed to
  connected clients.
- Read a message: body fetched on demand, cached, HTML rendered sandboxed with remote content
  blocked by default; opening a message marks it read.
- Web: add-account dialog, account/folder sidebar with unread counts, message list, reader.

## Capabilities

### New Capabilities

- `mail-accounts`: adding, verifying, listing and removing mail accounts and their credentials.
- `mail-sync`: keeping local folders and message headers in step with the server.
- `mail-reading`: listing and reading messages in the client.

### Modified Capabilities

None.

## Non-goals

- Sending, replying, moving or deleting mail (`add-compose-send`).
- OAuth sign-in for Gmail and Outlook (`add-oauth-sign-in`); until then those presets use app
  passwords where the provider allows them.
- Full-text search, attachments download, conversation threading across folders.

## Impact

- New server dependencies: `imapflow`, `mailparser`.
- New web dependency: `dompurify`.
- New tables: `accounts`, `mailboxes`, `messages`, `message_bodies`.
- New RPCs under `accounts.*`, `mailboxes.*`, `messages.*` and a `mail.events` stream.
