## Context

| Today | Source |
| --- | --- |
| `composeAtom` holds the initial `ComposeState`; `ComposeForm` keeps the edited draft in `useState`. Nothing is written anywhere | `state/mail.ts`, `ComposeDialog.tsx` |
| `ComposeForm` remounts when the layout switches between the dialog and the phone sheet (`resumed`), and Focus & Reply re-keys it on every `restart` | `ComposeDialog.tsx`, `FocusReply.tsx` `ReplyPane` |
| closing a changed draft asks "Discard this message?" with "What you wrote is not saved anywhere."; the phone sheet's Cancel does the same | `ComposeDialog.tsx` |
| Focus & Reply's Exit warns "The reply you are writing is not saved anywhere." | `FocusReply.tsx` |
| `mail.send` takes a `Draft` with parsed addresses and `replyToMessageId`. It is not idempotent: a lost answer followed by a retry sends twice | `contracts/compose.ts`, `MailComposer.ts` |
| a client disconnect interrupts that client's running RPCs, so a send can stop anywhere between SMTP and the Sent copy | effect `RpcServer` |
| `buildMime` makes the Message-ID while building, so it is unknown before SMTP | `compose/buildMime.ts` |
| SMTP errors are mapped to `auth`, `unreachable` and `protocol`, without saying whether the message body was already sent | `smtp/SmtpSender.ts` |
| a move deletes the local row; the destination's sync inserts a new row with a new id. A reply whose original was moved meanwhile fails with "The message you are replying to is gone" | `MailActions.ts` `removeLocally`, `MailComposer.ts` `loadOriginal` |
| Reply later's AI draft lives in `reply_later.draft_*`, with `draft_auto` for drafts made by automation. It only prefills compose | `ReplyLaterStore.ts`, migrations `0013`, `0026` |
| the IMAP Drafts folder is a normal folder under its account. IMAP `append` exists for the Sent copy, and the provider has `search` | `Sidebar.tsx`, `MailProvider.ts` |
| `mail.send`, `replyLater.discardDraft` and `mail.events` are `mail`; mail-only paired devices may send | `rpcAccess.ts` |
| in compact, while the connection banner shows, Send is disabled and nothing is queued | `useConnection.ts` `useChangesBlocked` |
| `forgetDevice` removes `kinglet.lastHost` and the service worker when the session ends | `lib/homeScreen.ts` |
| on the Mac, `before-quit` waits for `manager.quit()`, which stops the server child; the page is not asked | `apps/desktop/src/main.ts`, `lifecycle.ts` |
| the desktop window loads the web build from the server's address. The port is remembered but changes when it is taken | `apps/desktop/src/port.ts` |
| the last migration is `0028_device_previous_session` | `persistence/migrations.ts` |

## Goals / Non-Goals

**Goals:** a draft survives iOS ending the app, a closed compose, a lost connection, quitting the
Mac app and a host restart; a reply started on the iPhone can be finished on the Mac; a draft is
never sent twice; nothing a user typed is silently lost.

**Non-Goals:** see the [proposal](proposal.md).

## Decisions

### Prerequisite: a reply survives its original moving

Today a reply fails when its original moved, because the move gives the original a new row id.
That is a bug on its own: archiving the message on the iPhone while the reply dialog is open on
the Mac breaks Send. It ships first as its own `fix` PR, and drafts depend on it, since a draft
lives for days.

- `Draft` gains an optional `replyHeaders: { messageIdHeader, references }`. Every reply opener
  fills it from the `MessageDetail` it already loaded.
- `MailComposer.loadOriginal`: when the row is gone, find a row with that Message-ID in the same
  account outside Sent and Drafts. When none is found, thread with `replyHeaders` and skip marking
  answered. Reply later removal uses the same headers. Without `replyHeaders` it fails as today.

### Storage on the host

| Option | Decision |
| --- | --- |
| a `drafts` table on the host, id made by the client | **chosen**. One source of truth, works for mail-only devices, survives a phone being ended |
| IMAP Drafts folder as the store | rejected for now. Every save is an `APPEND` plus a delete of the previous copy, Gmail and Outlook behave differently, and a draft would need a Kinglet header to be found again. A later change can mirror host drafts there |
| `localStorage` only | rejected. Does not follow the user to the Mac and dies with the app's data |

Migration `0029_drafts`:

```sql
CREATE TABLE drafts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  state TEXT NOT NULL,
  to_text TEXT NOT NULL,
  cc_text TEXT NOT NULL,
  bcc_text TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  follow_up_days INTEGER,
  reply_to_message_id TEXT,
  reply_message_id_header TEXT,
  reply_references TEXT,
  content_hash TEXT NOT NULL,
  copy_of TEXT,
  copy_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_on TEXT NOT NULL,
  updated_by TEXT,
  send_message_id_header TEXT,
  send_stage TEXT,
  send_uncertain INTEGER NOT NULL DEFAULT 0,
  sent_rejected TEXT,
  ended_at TEXT
);
CREATE INDEX drafts_open ON drafts (state, updated_at);
CREATE INDEX drafts_reply ON drafts (reply_message_id_header);
```

| Column | Meaning |
| --- | --- |
| `state` | `open`, `sending`, `sent` or `discarded` |
| `content_hash` | SHA-256 of the content; kept on a tombstone, so a repeated save or send is recognised after the text is emptied |
| `copy_of`, `copy_reason` | set on a copy: the draft it came from and `changed`, `sent` or `discarded` |
| `updated_on`, `updated_by` | the device or host name at save time, and the device id (`NULL` for the host) |
| `send_message_id_header`, `send_stage` | the Message-ID fixed before SMTP, and `prepared` or `submitted` |
| `sent_rejected` | JSON array of refused recipients, for repeating the first result |

- **Id**: `DraftId`, a UUID the client makes with `crypto.randomUUID()` on the first change. The
  host refuses anything else. A save to an unknown id creates the draft.
- **Version**: 1 on creation, plus one for every accepted save.
- **Ended drafts** keep their row as a tombstone with the text fields emptied. A tombstone is
  purged 30 days after it ended.
- **Device name**: `RemoteCaller` gains the device's `id` and `name`. A local caller is the host
  and saves with the environment name, such as "Home Mac". A second Mac connected to the host is a
  device like a phone.
- **Reply headers**: the host reads the original's Message-ID and References from the store on
  every save whose `replyToMessageId` differs from the stored one, so a Focus & Reply retarget
  updates them. When that row is already gone it takes `replyHeaders` from the content.

### What a draft holds

| Field | Content | Why |
| --- | --- | --- |
| `accountId` | From | |
| `to`, `cc`, `bcc` | the text as typed, such as `"Bob Smith <bob@example.com>, carol@"` | half-typed addresses must survive; the host parses them on send |
| `subject`, `text` | Markdown with the quote and the signature, as in the field | the quote and signature were built when compose opened and may have been edited |
| `replyToMessageId`, `replyHeaders` | the original's row id and headers, or `null` | Reply mode, title and threading after a move |
| `followUpDays` | `null` or 1–30 | |

Not stored: Write or Preview, dictation's interim text, whether Cc is shown (shown when Cc or Bcc
is not empty, as today). Compose has no attachments; a draft has none. The title stays derived as
today.

### Contracts

```ts
DraftContent = { accountId, to: string, cc: string, bcc: string, subject: string, text: string,
                 replyToMessageId: MessageId | null, replyHeaders: ReplyHeaders | null,
                 followUpDays: FollowUpDays | null }
SavedDraft   = DraftContent & { id, version, updatedAt, updatedOn: string,
                 copy: DraftCopy | null, sendUncertain: boolean }
DraftCopy    = { of: DraftId, reason: "changed" | "sent" | "discarded", on: string, at }
DraftSaved   = { id, version, updatedAt, copy: DraftCopy | null }
DraftSummary = { id, version, accountId, to, subject, preview: string, mode: "new" | "reply" | "forward",
                 replyTo: { messageId, messageIdHeader } | null, updatedAt, updatedOn, copy, sendUncertain }
DraftError   = { reason: "tooMany" | "tooLarge" | "account", message: string }
```

| RPC | Payload | Success | Access |
| --- | --- | --- | --- |
| `drafts.list` | none | `DraftSummary[]`, newest first | `mail` |
| `drafts.get` | `{ id }` | `SavedDraft`, or `null` once ended | `mail` |
| `drafts.save` | `{ id, baseVersion, content }`; `baseVersion` 0 for a new draft | `DraftSaved` | `mail` |
| `drafts.send` | `{ id, baseVersion, content }` | `{ id, result: SendResult }` | `mail` |
| `drafts.discard` | `{ id }` | void; an ended or unknown id also succeeds | `mail` |

`mail.send` keeps its parsed `Draft` payload for agents and anything else that sends without a
draft. `drafts.send` is the final save and the send in one call: the content travels as typed and
the host parses it. Two calls (save, then send by version) would leave a gap in which another
device can save, and the host would have to send a version it no longer stores.

`preview` is the first 120 characters before the first quoted line. `MailEvent` gains
`DraftsChanged { id, version }`, with `version` `null` once the draft ended. The web maps it to the
keys `drafts` and `draft:<id>`.

Mail-only devices get all five RPCs: a phone without the assistant writes replies too.

### The save rule: the host never refuses a save

| Stored draft | Incoming save | Result |
| --- | --- | --- |
| none | any | created with that id, version 1 |
| `open`, version = base | any | stored as the next version |
| any state | same content hash | acknowledged with the stored version, nothing changes |
| `open`, version > base | different content | stored as a **new draft** with a new id, `copy_of` the old one, reason `changed` |
| `sent` or `discarded` | different content | stored as a **new draft**, reason `sent` or `discarded` |
| `sending` | different content | stored as a new draft, reason `sent` |

The answer's `copy` tells the client. It continues in the copy and shows a notice:

| Reason | Notice |
| --- | --- |
| `changed` | "Changed on Home Mac meanwhile. Your text is kept as a separate draft." |
| `sent` | "This draft was sent from Home Mac. Your text is kept as a new draft." |
| `discarded` | "This draft was deleted on Home Mac. Your text is kept as a new draft." |

The Drafts list marks a copy "Copy from Jane's iPhone". An open compose without unsaved changes
that receives `DraftsChanged` for its draft loads the newer version and shows "Updated on Jane's
iPhone · 14:32". When the draft ended, it closes with "Sent from Home Mac" or "Deleted on Home Mac".

Rejected:

| Option | Why not |
| --- | --- |
| last write wins | a phone coming back online would silently overwrite an hour of work on the Mac |
| refuse a stale save and ask "Use that version / Keep mine" | a dialog in the middle of typing, a second dialog on Send, and a background reconcile that has nobody to ask |
| a lock on the open draft | a phone ended in the background holds it forever |
| merging or a CRDT | much more code for one user typing on two devices at the same moment, which is rare |

The cost: two drafts where one was expected. The user deletes the one they do not want.

### Draft identity on the client

`ComposeState` gains `draftId: DraftId | null`. The id is made on the first change and written to
`composeAtom` for compose, and to `ReplyPane`'s `latest` and `initial` in Focus & Reply, before the
first save. A remounted `ComposeForm` gets it back through `initial`. When a save answers with a
copy, the new id replaces the old one in the same places.

Timers, the in-flight save, the acknowledged version and the status live in `state/drafts.ts`,
keyed by id and kept alive outside React. `ComposeForm` only reports changes and reads the status.
A layout switch or a Focus & Reply restart neither loses a pending save nor starts a second one.

### When the client saves

```
change ──1 s quiet──► drafts.save ──ack──► "Saved"
   │                       │
   └──5 s while typing─────┘          error or no answer ──► retry with backoff, "Saved on this iPhone"
close · Focus & Reply moves on · visibilitychange hidden · pagehide ──► save now
```

| Event | Action |
| --- | --- |
| compose opens | nothing. An untouched reply makes no draft |
| first change (differs from what compose opened with) | make the id, start the timers |
| 1 s without a change, or 5 s since the last save while typing | `drafts.save` with the last acknowledged version |
| a save is in flight | at most one per draft; the next waits and sends the newest content |
| close, Cancel, Esc | save now, close, notice "Draft saved" |
| `visibilitychange` to hidden, `pagehide` | save now |
| Send | stop the timers; `drafts.send` carries the content and the acknowledged version |
| Delete draft | confirm "Delete this draft?", then `drafts.discard` and remove the device copy |

The status line next to Send reads "Saving…", "Saved", "Saved on this iPhone" ("this Mac", "this
iPad", "this device" by platform) or "Not saved: <reason>". Nothing in the form changes because of
a save, except the id after a copy.

Rejected: saving on every keystroke (a WebSocket message per letter for no gain), and
`sendBeacon` or `fetch(keepalive)` on `pagehide` (a second HTTP write path on the remote listener
with its own CSRF handling; the device copy covers the same case).

### The device copy

`lib/drafts.ts` keeps `kinglet.drafts` in `localStorage`:

```json
{ "environmentId": "env-1", "drafts": { "<draftId>": {
  "baseVersion": 3, "content": { "accountId": "…", "to": "bob@example.com", "subject": "Re: Lunch", "text": "Friday works…" },
  "changedAt": "2026-12-19T14:32:05Z" } } }
```

- Written synchronously about 300 ms after each change, and at once on `visibilitychange` hidden
  and `pagehide`. Removed for a draft when the host acknowledges content with the same hash. So the
  copy exists only while the host has not confirmed the latest text, but it is already on disk
  when iOS ends the app.
- On every connect, each entry is saved with `drafts.save`, oldest first. There is no separate
  reconcile logic: the save rule decides, and a copy or ended draft gives the notice above.
  `account` (the account was removed) keeps the entry; Drafts shows it with "Choose another From".
- `forgetDevice` removes `kinglet.drafts` and `kinglet.openDraft` with `kinglet.lastHost`. A phone
  revoked while offline loses its unsent copy: a revoked device must not keep mail.
- A copy for another `environmentId` is ignored and removed.
- When `setItem` throws, the status reads "Not saved on this device" and the form keeps the text.

The copy is the one place mail text is kept on a phone. The service worker still stores nothing.
This is the exception to "nothing is queued while disconnected": only draft saves wait, never mail
changes or sends.

### Quitting the Mac app

`Cmd+Q` stops the local server, which is the host, without asking the page. Chosen: save before
quit. `before-quit` already waits for `manager.quit()`; before that it runs
`webContents.executeJavaScript("window.kinglet?.flushDrafts()")` in each window and waits until the
promise resolves or 2 seconds pass. `flushDrafts` saves every pending draft and resolves when the
host answered. In background-host mode the host keeps running and the flush is harmless.

Rejected: accept up to a second of loss and rely on the device copy. The window's origin includes
the server port, which changes when the remembered port is taken, and a copy under the old origin
is never seen again. The flush costs one call in a path that already waits.

### Opening and continuing drafts

| Where | Desktop | Compact |
| --- | --- | --- |
| sidebar | **Drafts** after Waiting, with the number of open drafts | the same entry in the Mailboxes screen |
| list | `DraftList.tsx` as list view `drafts`: account colour, To or "No recipients", subject or "(no subject)", preview, Reply or Forward, "Jane's iPhone · 14:32", "Copy from …", "Sending stopped"; a Delete button | the same rows full width; tapping opens the compose sheet, Delete draft is in the sheet |
| opening | the compose dialog with the draft | the compose sheet |
| Reply, Reply all, a suggested reply from Reply later | when an open draft replies to the same message, by row id or by Message-ID in the same account, the newest such draft opens instead, with "Continuing your draft from 14:32" | the same |
| Forward, New message, Follow up | always a new draft | the same |

The per-account IMAP Drafts folder keeps its place under the account. The top-level entry is
Kinglet's drafts.

**Back after a restart.** While compose shows a saved draft, `kinglet.openDraft` holds its id and
the time, and no mail. Closing, sending or deleting removes it. On start, when it is less than 24
hours old and the draft is still open on the host or in the device copy, compose opens with it.

### Send

`drafts.send { id, baseVersion, content }`:

1. **Save and claim**, in one transaction:

   | Stored | Then |
   | --- | --- |
   | `sent`, same content hash | return the stored result; nothing is sent |
   | `sending`, same content hash | wait for the running send and return its result |
   | otherwise | apply the save rule, which may make a copy; validate the addresses; set `state = 'sending'`, `send_stage = 'prepared'` and a new `send_message_id_header` on the resulting draft |

2. **Run on the host.** The send runs in a fiber of the `DraftSends` service, a `FiberMap` keyed by
   draft id in the server's scope. The RPC handler only joins it, so a client disconnect
   interrupts the join and not the send. A retry for the same draft joins the same fiber.
3. **SMTP.** `buildMime` takes the fixed Message-ID. Just before `adapter.send`, set
   `send_stage = 'submitted'`. `SmtpSender` reports whether an error came before the message body
   was sent (connection, login, `MAIL FROM`, `RCPT TO`) or at or after `DATA`.
4. **End.** On success, in one transaction: `state = 'sent'`, `sent_rejected`, text emptied,
   `DraftsChanged`. Then the Sent copy, Reply later removal and follow-up as today.
5. **Failure.** Before `DATA`: back to `open` with the error; compose stays open. At or after
   `DATA`: search the account's Sent folder for the Message-ID. Found: end as `sent`. Not found or
   the search fails: back to `open` with `send_uncertain`.

**At start**, every `sending` draft is resolved before the RPC endpoints open:

| `send_stage` | Then |
| --- | --- |
| `prepared` | back to `open`; nothing left the host |
| `submitted` | search Sent for the Message-ID. Found: end as `sent`. Otherwise `open` with `send_uncertain` |

Compose and the list show `send_uncertain` as "Kinglet stopped while sending this. Check Sent
before sending it again." A later successful send clears it. Gmail and Outlook may file the Sent
copy late, so "not found" can mean "not yet". That case stays uncertain rather than guessing.

| Risk | Covered by |
| --- | --- |
| socket drops after SMTP accepted, client retries | the retry joins the fiber or finds `sent` with the same hash and returns the first result |
| Send on the Mac and the iPhone at once with the same text | the second joins the first; one message |
| Send on two devices with different text | the second becomes a copy and is sent too: two messages, each as shown on its screen |
| the host stops during the send | the start-up table above |

A `sending` draft always has its fiber: the host resolves leftover `sending` drafts before it
accepts RPCs, so a retry never waits for a send that no longer runs.

### Discard

`drafts.discard` ends the draft as `discarded` and publishes `DraftsChanged`. Compose's **Delete
draft** sits next to Remind me; the desktop dialog's Discard button becomes Delete draft. Closing
never deletes.

### Focus & Reply and Reply later's suggested reply

- The reply composer in Focus & Reply saves like compose. Skip, Snooze, Done and Exit keep a
  changed reply as a draft, with "Reply kept in Drafts". Exit no longer asks.
- When a conversation has an open draft reply, Focus & Reply starts from that draft instead of the
  suggested reply. **Use draft** still offers to replace the text, with the existing confirmation.
- When a newer message arrives and the edited reply retargets it, `replyToMessageId` changes in
  the next save and the host reads the new headers.
- The suggested reply stays in `reply_later`, including `draft_auto`. It is not a draft until the
  user changes it in compose; Drafts lists only what the user wrote or edited.

### Limits and retention

| Limit | Value | When reached |
| --- | --- | --- |
| open drafts per profile | 1,000 | a new draft is refused with "Too many drafts. Delete some in Drafts." |
| text, on every save and on `drafts.send` | 256 KB of UTF-8 | "This draft is too long to save (over 256 KB)" |
| To, Cc, Bcc, subject | 10,000 characters each | the same message for that field |
| open drafts | kept until sent or deleted | |
| tombstones | 30 days after they ended | purged at start and once a day |
| removed account | its drafts are deleted with it | |

Why 256 KB: every save sends the whole content, so a draft at the limit costs 256 KB every 5
seconds while typing, which a phone on cellular can still carry. WebKit gives an origin about 5 MB
of `localStorage`, stored as UTF-16, so roughly 2.5 million characters: ten device copies at the
limit still fit. A typed reply with a quoted thread is a few kilobytes; 256 KB is about 40,000
words. `mail.send` without a draft keeps no new limit.

### Phase 7 notes

- An alert can open `#/alert/<arrivalId>`, and Reply starts a draft like any other.
- A push about a draft changed on another device is not planned.

### Test strategy

| Level | What |
| --- | --- |
| contracts | `compose.test.ts` (prerequisite): `replyHeaders` round-trip. `drafts.test.ts`: each schema, `DraftsChanged`, the `DraftId` UUID check, `preview` before the first quote. `rpcAccess.test.ts`: the five RPCs are `mail` |
| server | `compose.test.ts` (prerequisite): a reply after its original moved finds it by Message-ID, threads with `replyHeaders` when it is gone, and fails without them as today. `drafts.test.ts`: each row of the save rule, header re-read on a new reply target, limits on every save, cascade, tombstone purge, the migration. `draftSend.test.ts`: a retry with the same hash returns the first result with one SMTP call, a retry while sending joins the fiber, a client disconnect does not stop the send, the Message-ID is fixed before SMTP, errors before and after `DATA`, the Sent lookup, each start-up row. `remoteSocket.test.ts`: a mail-only device saves, lists and sends with its name as `updatedOn` |
| web | `drafts.test.tsx`: the 1 s and 5 s timers, the id surviving a layout switch and a Focus & Reply restart without a second save, close and `visibilitychange` saving, no draft for an untouched reply, the status line, each copy notice, the silent update, Delete draft, the Drafts list on desktop and compact, Reply opening an existing draft, reopening after a restart, `flushDrafts`. `draftCopy.test.ts`: the 300 ms copy, removal on acknowledgement, reconcile as ordinary saves, `forgetDevice`, the quota failure. `replyLater.test.tsx`: Focus & Reply keeps a changed reply and starts from a draft |
| desktop | `lifecycle.test.ts`: `before-quit` runs the flush with a 2-second cap before stopping the server |
| manual | task 2.1 and task 6.2 on a real iPhone, including going to the background right after typing |

### Requirements modified on top of unarchived changes

`app-shell` "Connection state" starts from
[`add-mobile-web-client`](../add-mobile-web-client/specs/app-shell/spec.md). `reply-later` "Focus &
Reply" and `mail-compose` "Reply, reply all and forward" start from `openspec/specs`. Apply this
change after the phase 3 to 5 changes are archived. Its deltas validate now.

## Risks / Trade-offs

- **iOS ends the app before the save leaves** → the device copy is on disk within 300 ms; task 2.1
  measures what reaches the host.
- **Mail text on the phone** → only the unconfirmed draft, removed on acknowledgement and when the
  session ends. A lost phone can hold a reply that never reached the host.
- **Extra drafts from the copy rule** → the list marks copies; Reply opens the newest.
- **"Check Sent" after a crash or a late Sent copy** → shown only when the host cannot tell.
- **A draft sent from another mail app** stays in Drafts. Kinglet cannot tell.
- **Closing no longer asks** → users who used close to throw text away get a draft they delete from
  the list. Every major client does the same.

## Migration Plan

Ship the prerequisite fix first. Migration `0029_drafts` is additive. Older clients keep sending
through `mail.send` and never save drafts. Rolling back the host leaves the table unused; drafts
written in the meantime are not shown until a build with this change runs again. A rolled-back
desktop simply quits without the flush.

## Open Questions

None.
