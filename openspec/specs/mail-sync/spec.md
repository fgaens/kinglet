# mail-sync Specification

## Purpose
Keeps a local copy of each account's folders and recent message headers so the client is fast and
agents can query mail without hitting the provider every time.

## Requirements

### Requirement: Folder sync
The system SHALL mirror every selectable folder of an account with its name, path, role (inbox,
sent, drafts, trash, junk, archive, all, other) and unread and total counts.

#### Scenario: Special-use roles
- **WHEN** the server marks `Sent Messages` with `\Sent`
- **THEN** that folder gets role `sent`

#### Scenario: Folder removed on the server
- **WHEN** a folder no longer exists on the server
- **THEN** it and its messages are removed locally on the next sync

### Requirement: Header sync window
The system SHALL keep headers (subject, from, to, cc, date, flags, size, attachment presence,
snippet when available) for the most recent 500 messages of the inbox and of each folder the user
opened, and SHALL fetch older messages page by page when the user scrolls past them.

#### Scenario: Initial sync
- **WHEN** an account with 10 000 inbox messages is added
- **THEN** the newest 500 inbox headers are stored and listed newest first

#### Scenario: Load older
- **WHEN** the user scrolls to the end of the stored messages
- **THEN** the next 100 older messages are fetched and appended

### Requirement: Incremental updates
The system SHALL pick up new messages, flag changes and deletions made elsewhere: immediately for
the inbox while connected (IMAP IDLE where supported) and at least every 5 minutes for other synced
folders. When a folder's UIDVALIDITY changes, its local messages SHALL be discarded and re-synced.

#### Scenario: New mail
- **WHEN** a message arrives in the inbox while Kinglet is running
- **THEN** it appears in connected clients within 30 seconds without a manual refresh

#### Scenario: Read on another device
- **WHEN** a message is marked read on a phone
- **THEN** it shows as read in Kinglet after the next sync of that folder

### Requirement: Sync status and manual refresh
The system SHALL expose per-account sync status (`idle`, `syncing`, `error` with message and time)
and SHALL let the user trigger a sync. An error that only a new sign-in can fix SHALL be marked as
requiring sign-in.

#### Scenario: Server unreachable
- **WHEN** the IMAP server cannot be reached
- **THEN** the account shows an error with the reason and sync retries with backoff

#### Scenario: Sign-in required
- **WHEN** an OAuth account's refresh token is revoked
- **THEN** the account shows an error with a "Sign in again" action and sync stops retrying until the
  user signs in

### Requirement: Live client updates
The system SHALL push account, folder and message changes to every connected client.

#### Scenario: Two windows
- **WHEN** a message is opened in one browser window
- **THEN** it shows as read in a second window without reload

### Requirement: OAuth access tokens
The system SHALL connect OAuth accounts with an access token over IMAP (XOAUTH2) and SMTP (OAuth2),
refresh the token with the stored refresh token before it expires, store a rotated refresh token,
and refresh once more and retry when the server rejects an access token.

#### Scenario: Token about to expire
- **WHEN** the cached access token expires in less than a minute
- **THEN** the next connection uses a freshly refreshed token

#### Scenario: Token rejected
- **WHEN** the IMAP server rejects a cached access token
- **THEN** the system refreshes it once and reconnects without surfacing an error

### Requirement: Messages found by a search
The system SHALL store messages found on the mail server outside the loaded part of a folder, and
SHALL keep them out of everything but search results (also the assistant's), Snoozed, Reply Later
and the lists of muted and watched conversations until the folder is loaded that far back. Until
then they SHALL NOT be listed or counted in a folder or inbox, triaged, notified about, or used to
decide on a sender, and SHALL NOT change which older messages are loaded next. Searching again SHALL
refresh the flags of those it matches, in Kinglet or only on the mail server, and remove those that
no longer exist. A search SHALL NOT store or clear the UIDVALIDITY of a folder that sync loads: when
the server's differs, the search SHALL skip that folder, start a sync and report the folder as
changed on the mail server; when none is stored yet, it SHALL search without storing it. "Find more"
SHALL search a folder anew when its UIDVALIDITY changed since the previous step.

#### Scenario: No gap in the folder
- **WHEN** a folder holds its newest 500 messages, a search finds message 3 000, and the user loads
  older messages in that folder
- **THEN** messages 501 to 600 are added and message 3 000 is not listed there yet

#### Scenario: Folder that was never opened
- **WHEN** a search found one message in a folder that was never opened and the user opens that folder
- **THEN** its newest 500 messages are loaded

#### Scenario: Gap left by a rule run
- **WHEN** a rule run loaded the inbox back to 1 March and a search finds a message dated last year
  whose UID lies among the loaded ones
- **THEN** it is listed in the search results and not in the inbox

#### Scenario: Search changes nothing else
- **WHEN** a search finds an old inbox message from a sender without a Screener decision
- **THEN** the sender gets no decision, no notification is shown and no agent turn starts

#### Scenario: Deleted on another device
- **WHEN** a found message is deleted on a phone and the user searches the server for it again
- **THEN** it is no longer listed

#### Scenario: Folder was rebuilt on the server
- **WHEN** the UIDVALIDITY of a folder that was never opened changed and the folder holds found
  messages
- **THEN** opening or moving those messages fails without touching another message, and the next
  server search discards them and finds the messages anew

#### Scenario: Inbox was rebuilt on the server
- **WHEN** the UIDVALIDITY of the inbox changed and the user searches the mail server before the
  next sync
- **THEN** the search reports the inbox as changed on the mail server, sync loads it anew, and none
  of its messages is notified about as new mail or starts an agent turn

#### Scenario: Search before the first sync
- **WHEN** the user searches the mail server before the first sync of a new account's inbox finished
- **THEN** the found messages are listed and that first sync notifies about none of its messages

#### Scenario: Find more after a rebuild
- **WHEN** a folder was rebuilt on the server after a search found mail in it and the user presses
  "Find more"
- **THEN** that folder is searched anew and no message is listed that does not match
