## Why

nai can read mail but not answer it. Writing and triaging are also what agents will do on the
user's behalf (draft replies, archive newsletters), so the server needs these as service methods
before agents can call them.

## What Changes

- Compose a new message, reply, reply all and forward, with quoting and threading headers
  (`In-Reply-To`, `References`), sent over SMTP with the account's credentials.
- Keep a copy in the Sent folder for providers that don't do it themselves.
- Message actions: mark read/unread, flag/unflag, archive, move to trash (delete permanently when
  already in trash), move to junk or back to inbox, move to any folder; applied on the server and
  reflected locally right away.
- Web: compose dialog, reader toolbar, list keyboard shortcuts for the common actions.

## Capabilities

### New Capabilities

- `mail-compose`: writing and sending messages.
- `mail-actions`: changing flags and moving messages.

### Modified Capabilities

None.

## Non-goals

- Server-side drafts, attachments in outgoing mail, rich-text editor, undo send, scheduled send.

## Impact

- New server dependency: `nodemailer`.
- `MailConnection` gains `move`, `expunge` and `append`; `MailProviderAdapter` gains `send`.
- New RPCs `mail.send`, `messages.setFlags`, `messages.move`, `messages.delete`.
