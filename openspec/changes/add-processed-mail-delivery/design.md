## Context

What happens today between a new inbox message and what the user sees, after
[`add-durable-mail-handoff`](../add-durable-mail-handoff/design.md) (4a):

| Step | What runs | Result |
| --- | --- | --- |
| 1 | `MailSync.syncMailbox`: `fetchUidRange(max + 1)`, or `fetchNewest` when the inbox was empty | headers fetched |
| 2 | `MailStore.upsertHeaders` commits | the row is listed by `messages.list` from now on; the inbox's unread count comes from IMAP `STATUS` and already includes it |
| 3 | `MessagesChanged`; the web client refetches | the message shows in every client, local and paired |
| 4 | `Notifier.checkInbox`: UIDs above an in-memory watermark, `newMailVerdict` | `imbox` alerts at once; `smart` waits up to 60 s for a label |
| 5 | `MailAutomation.step` per account: triage turn, then 4a's `commitBatch` (cursor, handled, queue entry, drafts) | the rule run is queued with a `jobId` |
| 6 | the run starts when its thread is free and the usage guard allows; `AgentThreads.runEnded` reports the outcome | the message moves; the row disappears |

| Gap | Effect |
| --- | --- |
| visible at step 2 | a newsletter flashes in the Inbox and its unread count until step 6 |
| alert at step 4 | an alert for mail a rule archives seconds later |
| Smart waits for a label, not a run | a newsletter labelled `action` alerts although its rule trashes it |
| decision in memory | nothing records whether an arrival was announced |
| notification click opens the old row id | a message the rule moved cannot be opened from its alert |

Two things already hold and must keep holding: the body prefetch and triage read with
`BODY.PEEK` and `markSeen: false`, so processing never marks mail read; and the
[device permission classes](../add-device-pairing/design.md) put `messages.list`,
`mailboxes.list`, `senders.*`, `mail.events`, `environment.*` and `notifications.events` under
`mail`, so a paired device reads exactly what the host's window reads.

## Goals / Non-Goals

**Goals:** no Inbox row, unread count or alert for new mail that automation can still move or
label, until it did or 60 seconds passed; alerts at most once and never for mail that left the
Inbox; decisions survive a restart; one view for every client.

**Non-Goals:** see the [proposal](proposal.md).

## Decisions

### No setting, the same for every client

The idea document proposed **After processing** as an option "for linked clients". I dropped the
option and apply it to every client. A per-client or per-host switch would let the Mac and the
phone disagree about the Inbox and its unread count, and phase 6 needs one push decision per
arrival. The cost is up to 60 seconds of delay for mail that automation can touch, and only while
automatic triage is on. Mail automation cannot touch is released when it is stored. The per-client
**Show** toggle lists pending mail on that client without changing any decision.

### What an arrival is

An arrival is decided by UID, not by fetch path. When `syncMailbox` handles a mailbox with role
`inbox` whose stored `uid_validity` is not null and equals the server's, it passes the previous
pass's `uid_next` to `upsertHeaders`. In the same transaction, each header with `uid >= uid_next`
gets `INSERT INTO mail_arrivals ... ON CONFLICT (mailbox_id, uid_validity, uid) DO NOTHING`.

| Case | Arrival |
| --- | --- |
| new mail in a synced inbox | yes |
| first message into an empty inbox (Inbox Zero), which goes through `fetchNewest` | yes |
| first sync of an account (`uid_validity` null) | no |
| UIDVALIDITY changed | no; earlier unreleased arrivals of that mailbox are released with `reset` and a quiet alert |
| `loadOlder`, `loadBackTo` (UIDs below `uid_next`) | no |
| `storeFound` from a search | no; the row becomes an arrival only when sync later makes it visible with a UID at or above `uid_next` |
| a message moved back into the Inbox (new UID) | yes; automation skips it by Message-ID as today |

The first sync pass of each mailbox after the process starts is catch-up: `MailSync` keeps the
mailboxes it synced in memory and sets `catch_up = 1` on the arrivals of that first pass. They are
recorded, wait and release like any other arrival, but `decideAlert` makes them `stale`, so mail
that came in while Kinglet was closed is not replayed as alerts.

`message_id` holds the `messages.id` at arrival without a foreign key, because a move deletes that
row and the record must stay.

```sql
-- 0027_mail_delivery
CREATE TABLE mail_arrivals (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mailbox_id TEXT NOT NULL,
  uid_validity TEXT NOT NULL,
  uid INTEGER NOT NULL,
  message_id TEXT,
  message_id_header TEXT,
  stored_at TEXT NOT NULL,
  deadline_at TEXT NOT NULL,
  processing TEXT NOT NULL,
  job_id TEXT,
  thread_id TEXT,
  job_outcome TEXT,
  processed_at TEXT,
  released_at TEXT,
  release_reason TEXT,
  hold TEXT,
  alert TEXT NOT NULL,
  quiet_reason TEXT,
  moved_by_job INTEGER NOT NULL DEFAULT 0,
  catch_up INTEGER NOT NULL DEFAULT 0,
  UNIQUE (mailbox_id, uid_validity, uid)
);
CREATE INDEX mail_arrivals_open ON mail_arrivals (deadline_at)
  WHERE released_at IS NULL OR alert = 'pending' OR processing != 'done';
CREATE INDEX mail_arrivals_message ON mail_arrivals (message_id);
```

`deadline_at` is `stored_at + 60 s` (`DELIVERY_DEADLINE`, the value of `SMART_TIMEOUT`). The
deadline, the 5-minute stale limit and the Smart timeout come from a `DeliveryTimes` context
reference with these defaults; tests set shorter ones through the test app's options and run on the
real clock instead of `TestClock`, because the sync, agent and MCP fibers of one test run on it.

### Who waits

At insert, inside the header transaction, with the settings passed in:

| Condition | Insert as |
| --- | --- |
| automatic triage on, the message unread, and a rule on new mail covers the account or the policy is `smart` | `waiting`, unreleased, alert `pending` |
| otherwise | `done`, released `immediate`, alert `pending` |

`MailDelivery.admit(accountId, { hidden, denied })` then runs on `MessagesChanged`, after the caller
ran `screener.screen` and read `screener.hiddenAmong` and `screener.deniedAmong`. The caller,
`MailDelivery.check`, runs only while the account has an arrival that is `waiting` or whose alert is
`pending`. `admit` reads only
the database and makes no Screener pass or agent call. It does not take the automation lock. It
sets `done` and releases `processed` for each `waiting` arrival that automation will not move or
label: read, muted, denied, hidden by the Screener or from a sender whose destination is not the
Inbox with no covering rule on new mail, handled before by Message-ID, older than 7 days, at or
below the automation cursor, or only waiting for a Smart label it will not need. It uses
`automationEligibility`, extracted from `MailAutomation.candidates`, which `step` also uses.

### States and forward-only transitions

| Column | Values |
| --- | --- |
| `processing` | `waiting`, `job`, `done` |
| `job_outcome` | `succeeded`, `failed`, `cancelled`, `skipped`, `unknown`, `expired` |
| `release_reason` | `immediate`, `processed`, `deadline`, `reset` |
| `hold` | `noAgent`, `usageLimit`, `agentError`, `approval`, `busy` (set on a deadline release) |
| `alert` | `pending`, `announce`, `quiet` |
| `quiet_reason` | `moved`, `snoozed`, `read`, `policy`, `stale`, `duplicate`, `reset` |

| Transition | Writer | Guard |
| --- | --- | --- |
| insert `waiting` or `done` + `immediate` | `upsertHeaders` transaction | `ON CONFLICT DO NOTHING` |
| `waiting` → `done`, release `processed` | `admit` | `WHERE processing = 'waiting'` |
| `waiting` → `job` (`job_id`, `thread_id`) | 4a's `commitBatch`, same transaction | `WHERE processing = 'waiting'` |
| `waiting` → `done`, release `processed` (triage answered with no rule, or 3 failed turns) | `commitBatch`, for every `waiting` arrival of the mailbox at or below the new cursor | `WHERE processing = 'waiting'` |
| `waiting` → `done`, release `processed` when the cursor moves without a batch (triage off, no candidates) | `MailAutomation.step`, in the transaction that moves the cursor | `WHERE processing = 'waiting'` |
| `job` → `done` with `job_outcome` | `runEnded`, recovery, 24-hour expiry | `WHERE processing = 'job' AND job_id = :job` |
| unreleased → released `processed` when it becomes `done` | the same transaction | `WHERE released_at IS NULL` |
| unreleased → released `deadline` with `hold` | deadline worker | `WHERE released_at IS NULL AND deadline_at <= :now` |
| unreleased → released `reset` | UIDVALIDITY change | `WHERE released_at IS NULL` |
| `pending` → `announce` or `quiet` | `decideAlert` only | `WHERE alert = 'pending'` |

No write moves a column backwards. When `admit` and `commitBatch` race for one arrival, SQLite
serializes them and the second update matches no row. A run queued for an arrival that `admit`
already released is a late result. A reply arrival is `done` at `commitBatch` even when a draft
was queued; the draft fills in after release.

A `job` arrival older than 24 hours becomes `done` with `job_outcome = expired`, so its row stops
showing a hold. `processed_at` stays null, because nothing processed it. The run itself stays queued: the usage guard promises that held runs start once
usage allows, and weekly or monthly windows can hold them longer than 24 hours.

### `decideAlert`, the only writer of `alert`

`decideAlert` and every other write to `mail_arrivals` live in `MailArrivals`, a store-level service
in `MailCore` next to `MailStore`. `MailDelivery` cannot own them: it depends on `MailAutomation`
for the account holds, and `commitBatch` must release and decide inside its own transaction, so the
writer sits below both. `MailArrivals` publishes `NewMail` on its own stream, which `Notifier`
merges into `notifications.events`, and `DeliveryChanged` on `MailEvents`.

`decideAlert(arrivals, options)` runs inside the transaction that releases or late-labels the
arrivals, and returns the items to announce. It is the single place that writes `alert`, and phase
6 adds its push-outbox insert there. Per arrival, in order:

| Check | Result |
| --- | --- |
| released `reset` (UIDVALIDITY change) | `quiet`, `reset` |
| `catch_up`, or `now - stored_at` > 5 minutes | `quiet`, `stale` |
| no row with this `message_id_header` (or `message_id`) in this inbox | `quiet`, `moved` |
| snoozed | `quiet`, `snoozed` |
| read | `quiet`, `read` |
| an earlier arrival in this call, or one announced in the last 5 minutes, has the same `message_id_header` | `quiet`, `duplicate` |
| `newMailVerdict` with current mute, Screener, watch, sender preference, destination; under Smart the stored label, no label = notify | `announce`, or `quiet`, `policy` |
| Smart, no label yet, deadline ahead, released `immediate` (triage off) | stays `pending` |

`MailDelivery.check` and the deadline worker decide per account, so copies of one message in two
accounts are usually decided in separate calls; the 5-minute look-back keeps them to one alert.

Alerts are **at most once**. The decision commits before `NewMail` is published, so a crash after
the commit loses that alert and never repeats it. The items of one call form one `NewMail`, which
groups more than three as "N new messages". Under Smart with automatic triage off, `MailDelivery`
asks `MailTriage.labelsFor` as `notifySmart` does today and calls `decideAlert` on the answer. The
deadline worker decides whatever is still `pending` at the deadline.

### The deadline worker

One fiber in `MailDelivery`. It reads the earliest open `deadline_at`, sleeps until then or until a
new arrival wakes it, and releases due rows, deciding their alerts. It takes no automation lock, no
triage semaphore, no `queueLock` and no agent call. `hold` is chosen in this order:

| `hold` | When |
| --- | --- |
| `noAgent` | the account's automation hold is `noAgent`, or the job's thread has no usable provider |
| `usageLimit` | the account's hold is `usageLimit`, or the job waits for the usage guard |
| `agentError` | the account's hold is `agentError` |
| `approval` | the job's rule thread waits for the user's approval or answer |
| `busy` | otherwise: a triage turn, another run of the rule or the check is still going |

The worker also expires 24-hour-old `job` arrivals and prunes rows older than 30 days whose
processing and alert are final, hourly. A failed round, including reading the next wake-up, is
logged and retried after 5 seconds (`DeliveryTimes.retryAfter`), so the loop never ends.

### Ends of runs

`MailDelivery` consumes 4a's `AgentThreads.runEnded`. In one transaction it moves the job's
arrivals to `done` with the outcome, releases those still unreleased (`processed`) and calls
`decideAlert` for them. For arrivals already released it sets `processed_at` and publishes
`DeliveryChanged`. The MCP tools `move_messages` and `delete_messages`, called by a rule run whose
grant carries the turn's `jobId`, set `moved_by_job` on that job's arrivals for the messages they
moved. The MCP endpoint has no snooze tool, so a run cannot snooze. `DeliveryChanged` follows every
release and `processed_at` update except an `immediate` release, which the `MessagesChanged` of the
same sync already covers. Health counts
`movedAfterAlert` as `alert = 'announce' AND moved_by_job = 1`.

### The processed Inbox

One SQL fragment joins the existing filters: `m.id NOT IN (SELECT message_id FROM mail_arrivals
WHERE released_at IS NULL AND message_id IS NOT NULL)`.

| RPC or query | Change |
| --- | --- |
| `messages.list` for `allInboxes`, `destination`, `sender` and a `mailbox` with role `inbox` | hides unreleased rows unless the input says `pending: "show"`; the result gains `pending` (unreleased count in the scope, the latest `deadline_at` among them, the most serious hold among them in the order `noAgent`, `usageLimit`, `agentError`, `approval`, `busy`, and its `detail`: the pause text or the rule's name) and `sorting` (`{ messageId, hold }` for listed rows whose processing is not `done`); both keys are optional and only present for these scopes. The filter applies to every `mailbox` scope, because only inbox rows can be unreleased |
| `messages.list` for search, Snoozed, Reply Later and other folders | unchanged |
| `mailboxes.list` | an inbox's unread count subtracts its unread rows that are unreleased **or** hidden by the Screener, counted once (one query) |
| `senders.summary`, `senders.bundles` | `visibleInbox` hides unreleased rows; `senders.bundles` takes an optional `pending: "show"` for Paper Trail's Show, `senders.summary` always hides them |
| `messages.markAllRead` | never marks an unreleased row, also while Show is on |
| `mail.events` | new `DeliveryChanged { accountId }`; the web client invalidates the `MessagesChanged` keys, every list it opened (the event names no mailbox) and `mailboxes` |
| new `messages.locate { messageId }`, class `mail` | `{ _tag: "found", messageId }`, `{ _tag: "moved", messageId, mailboxId, mailboxName, by }` with `by` the rule name or null, or `{ _tag: "gone" }` |
| `environment.get`, `environment.events` | health gains `delivery`; the stream also recomputes on `MessagesChanged` and `DeliveryChanged` |
| `notifications.events` | `NewMail` comes from `decideAlert` |

`DeliveryChanged` is a separate event because `MailAutomation`, `MailDelivery` and Reply Later all
react to `MessagesChanged`. The agent's tools and rule runs read the raw store.

`messages.locate` finds the arrival by its original `message_id`, then the account's current row
with the same `message_id_header`, preferring the inbox. When no row is found and the account's
Archive, All Mail, Trash or Junk folder was never opened, it syncs those folders first, as opening
them would, and looks again; a message moved to another folder that was never opened is `gone`. A
message without an arrival record is `found` while its row exists. `by` is the title of the job's
rule thread when `moved_by_job` is set. It carries a name and a folder, no conversation content, so
devices without `assistant` may read it.

`MailActions` deletes a moved row and adjusts both folders' counts in one transaction, so the
Inbox count never includes a pending row between the two writes.

### Status in the client

| Hold of the scope's pending mail | Line above the list | Row badge |
| --- | --- | --- |
| none or `busy` | "Sorting 2 messages · They appear by 14:32" · Show | "Sorting" |
| `noAgent` | "… · No agent is signed in. They appear by 14:32" | "No agent" |
| `usageLimit` | "… · Paused: Weekly limit is 92% used. They appear by 14:32" | "Paused" |
| `agentError` | "… · The agent failed and will try again. They appear by 14:32" | "Agent error" |
| `approval` | "… · Newsletters waits for your approval. They appear by 14:32" | "Waits for approval" |

The time is the latest pending `deadline_at`, which is always in the future because overdue
arrivals are released. The badge shows on rows in `sorting`, whether listed through Show or
released by the deadline, and disappears at most 24 hours after the arrival. A row released by the
deadline shows the hold recorded then; an unreleased row listed through Show and the line show the
current hold, worked out as the deadline worker does. The Show toggle is kept per list on each
client and lasts for the page session.

Health gains, in JSON only:

```ts
delivery: {
  pending: number,
  sorting: number,
  lastProcessedAt: IsoDateTime | null,
  week: {
    arrivals: number,
    waited: number,
    byDeadline: number,
    movedAfterAlert: number,
    medianSeconds: number | null,
  },
}
```

`medianSeconds` is the median of `released_at - stored_at` over arrivals that waited. Delivery does
not change the overall status.

### Notification clicks

The web client's `NewMail` click calls `messages.locate`. `found` opens the message, `moved` opens
it in its folder with a note "Moved to Archive by Newsletters" ("Moved to Archive" when the user
moved it), and `gone` shows "This message is no longer in Kinglet". Notes use the existing notice
toast. When the host cannot be asked, the click opens the announced message as before.

### Recovery at startup

After 4a's recovery and before the deadline worker starts:

| Found | Action |
| --- | --- |
| unreleased, deadline passed | released `deadline` with the current hold; `decideAlert` makes it `stale` when stored more than 5 minutes ago |
| unreleased, deadline ahead | the worker waits for it |
| `waiting` above the cursor | automation catches up with stored labels and picks (4a) |
| `waiting` at or below the cursor | `admit` makes it `done` |
| `job` whose entry is still queued | unchanged |
| `job` whose run's `UserMessage` has an outcome | `done` with that outcome |
| `job` whose run was cut off (thread interrupted, no outcome) | unchanged; 4a restarts the run |
| `job` with no queue entry and no run item | `done`, `unknown` |
| released, alert `pending` | `decideAlert` |

### What phases 5 and 6 reuse

| Later need | Provided here |
| --- | --- |
| a mobile Inbox of processed mail | the server-side filter, `pending` and `sorting` |
| one push decision per arrival | `decideAlert` in the release transaction |
| a durable push per device | phase 6 inserts `push_outbox (device_id, arrival_id) UNIQUE` inside `decideAlert` |
| an opaque event id | `mail_arrivals.id` |
| opening a pushed alert | `messages.locate` |
| a fresh snapshot after reconnect | `messages.list`, `mailboxes.list` and health |

### Requirements modified on top of unarchived changes

`host-environments` "Environment health" and "Live environment updates" start from
[`add-mail-host-environments`](../add-mail-host-environments/specs/host-environments/spec.md).
The rest start from `openspec/specs`. Archive phases 1 to 3 and `add-durable-mail-handoff` first.

## Risks / Trade-offs

- **Mail hidden by a fault** → the deadline worker depends only on the database. Tests block the
  agent, the automation lock, the triage semaphore and the rule thread, and still see the release
  at 60 s.
- **Default behaviour changes** → mail that automation can touch appears up to 60 seconds later.
  It only applies with automatic triage on, and the Sorting line says why.
- **The deadline wins often** → 40-message batches and the global triage turn can exceed 60 s.
  Health counts `byDeadline` so the pilot can decide on smaller live batches.
- **A late rule moves announced mail** → counted as `movedAfterAlert`, not withdrawn.
- **An alert lost in a crash** → at most once by design. Phase 6's outbox in the same transaction
  makes push durable.
- **One extra row per new inbox message** → a partial index on open rows, 30-day pruning.
- **Other mail apps show the mail first** → stated in the README.

## Migration Plan

Archive phases 1 to 3 and `add-durable-mail-handoff` first. `0027_mail_delivery` is additive.
Arrivals start with the next incremental sync. To roll back, stop the host. An older build ignores
the table, so pending mail becomes visible and is not announced.

## Open Questions

- Whether the web client should close a desktop notification it showed when a late rule moves that
  message. It can only close notifications of its own page session.
