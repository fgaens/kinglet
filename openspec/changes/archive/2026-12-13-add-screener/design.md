## Context

Mail is synced over IMAP into SQLite (`messages`, `mailboxes`); only the inbox and folders the user
opened are synced. Muting (`MailMute`) already shows the pattern for a local rule applied after each
`MessagesChanged`. Triage (`MailTriage`) runs a one-shot agent turn and parses a JSON answer.
`Notifier` keeps per-inbox UID watermarks so mail present before an account was added is not
announced. Nothing persists server settings; T3 Code's `serverSettings.ts` is the reference.

## Goals / Non-Goals

**Goals:** screen first-time senders locally and reversibly, keep the sender model usable for the
next per-sender features, persist settings in a file a user can read.

**Non-Goals:** server-side rules, deleting mail, per-account decisions, screening non-inbox folders.

## Decisions

### Settings store

`ServerSettings` is an Effect `Schema.Struct` whose fields use `withDecodingDefault`, so
`decodeSync(ServerSettings)({})` gives the defaults. `ServerSettingsPatch` mirrors it with
`optionalKey` fields. The file `userdata/settings.json` holds only values that differ from the
defaults (deep strip, like T3 Code), written to a temp file in the same folder, fsynced and renamed
(mode 0600). A corrupt or invalid file logs a warning and falls back to defaults; the next update
rewrites it. Updates run under a semaphore and publish the new settings on a PubSub;
`settings.events` streams them.

### Sender model

`messages.sender` holds the normalized (trimmed, lower-case) first `From` address, filled on insert
and backfilled by the migration, with an index. `senders(address PK, name, decision, decided_at,
source, suggestion_*)` is global across accounts. `source` records why a decision exists (`user`,
`grandfathered`, `contacted`, `reply`). The next change can add a destination column to
the same table.

### When mail is screened

The Screener only looks at inbox-role mailboxes. `screener_marks(mailbox_id, uid)` stores, per
inbox, the highest UID present when screening started for it. Turning the Screener on clears the
marks and grandfathers every sender in local mail and every recipient of local sent mail that has no
row yet, leaving pending and denied senders alone and never grandfathering the user's own addresses.
On each pass (`MessagesChanged`, settings change), Sent folders that are not synced yet are marked
synced, and an inbox without a mark that has synced gets one at its current highest UID, so a newly
added account's existing mail is grandfathered like it is not notified. A UIDVALIDITY reset drops the
inbox's mark to 0, since the new UIDs say nothing about what was there before. Messages at or below
the mark from a sender without a row are allowed (`grandfathered`). Otherwise an undecided or pending
sender becomes `allowed` when it appears in `To`/`Cc` of mail in a Sent folder or sent from Kinglet
(`contacted`), or the message replies to a message in a Sent folder (`reply`, via `In-Reply-To` or
`References`, looked up with one indexed `IN` on `message_id`). Mail claiming one of the user's own
addresses only counts as written by the user when it sits in a Sent folder; in the inbox that sender
is screened. Otherwise it becomes `pending`. User decisions are never overridden; writing to a
denied sender keeps them denied. Sending from Kinglet records the recipients as contacted right
away; turning the Screener on also syncs the Sent folders so later replies are recognised.

### Hiding

While enabled, inbox and All inboxes lists keep a message only when its sender is `allowed` or it
has no sender address. Undecided senders are hidden too, so new mail never flashes in the inbox
before its pass. Inbox unread counts subtract hidden unread mail. Triage skips hidden mail.

### Screened Out folder

With `moveScreenedOut`, denying moves the sender's inbox mail to `Screened Out` (created at the top
level when the account has no folder with that path, then synced); later mail from denied senders
is moved on each pass. Allowing a denied sender moves their `Screened Out` mail back to the inbox.
Turning the setting off leaves mail where it is. Nothing is ever deleted.

### Notifications

`Notifier` runs a screening pass before it announces arrivals and drops messages whose sender is
not allowed. The pass is serialized with a semaphore, so the order of the two listeners does not
matter.

### AI suggestions

A shared `OneShotTurns` service (status check, turn with approvals declined, timeout, usage update) is
used by triage and by `SenderSuggestions`. The prompt lists up to 30 pending senders without a
suggestion with name, address, count and up to three subjects/snippets, and asks for
`[{"address","category","reason"}]`. Parsing keeps entries for listed addresses with a known
category and clips the reason to 120 characters. Suggestions never change a decision.

### Web

`listViewAtom` gains `screener` and `screenedOut`. `ScreenerView` renders sender cards for both.
Samples open the message in the reader. Batch chips appear once suggestions exist: Allow all people,
Allow all receipts, Deny all cold outreach. `shortcutFor` receives screener actions when a
Screener view is shown; `j`/`k`/`y`/`n` then act on senders and the other keys keep their meaning.

## Risks / Trade-offs

- A spoofed `From` of an allowed address passes the Screener; IMAP gives no authentication result
  to check. Same as HEY without DMARC.
- Mail from a sender whose pass failed stays hidden until the next pass; passes run after every
  sync.
- Global decisions: allowing an address allows it for every account.
