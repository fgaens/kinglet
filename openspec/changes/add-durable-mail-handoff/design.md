## Context

`MailAutomation.step` after a successful triage turn, today:

| Order | Call | Durable | What a crash right after it loses |
| --- | --- | --- | --- |
| 1 | `MailTriage.askLocked` saves labels (and `rule_id` on existing label rows) | yes | nothing |
| 2 | `moveTo(past)` (`setAutomationUid`) | yes | the rule runs and drafts of the batch, because the mail is now below the cursor |
| 3 | `markHandled` (`automation_handled`) | yes | same; the mail also never counts as new again |
| 4 | `rules.runOnNewMail` per picked rule → `AgentThreads.startRun` → `AgentStore.enqueue` | yes | the later rules of the batch; a failure is caught and only logged (lines 252–258) |
| 5 | drafts pushed to an in-memory list and queued in `check`'s `ensuring` | no | every draft of the check |

Other gaps the review confirmed in the code:

| Gap | Code | Effect |
| --- | --- | --- |
| Rule picks for `label: false` candidates are never stored | `MailTriage.askLocked`, lines 183–198: only `needsLabel` rows are saved, and `saveTriageRules` is an `UPDATE` of existing `message_triage` rows | after a crash before step 2, Feed, Paper Trail and screened mail is triaged again |
| Pending drafts are dropped at startup | `ReplyDrafts.ts:38` `clearPendingDrafts(null)` | an automatic draft queued before a restart never comes |
| No run outcome | `resumeInterrupted` restarts any rule thread whose status was not `idle` or `error` | a run whose turn completed just before the stop runs again |
| One lock for all accounts | `MailAutomation` `lock` (`Semaphore.makeUnsafe(1)`) around `check` | account B's check waits for account A's entire check, including several 3-minute turns |
| One triage semaphore | `MailTriage` `semaphore` around `askLocked` and the manual run | triage turns of all accounts run one at a time |

`AgentStore.updateQueue` is a read-modify-write of `threads.queue_json` under an in-memory
`queueLock`, outside any transaction. `MailStore`, `AgentStore` and `ReplyLaterStore` share one
`SqlClient`, so statements inside `sql.withTransaction` from any of them join the same
transaction.

## Goals / Non-Goals

**Goals:** a triage answer's consequences are committed or not at all; nothing committed is lost
or done twice by a restart; a run that ended is never restarted; no second triage turn after a
crash; accounts do not wait for each other's checks.

**Non-Goals:** see the [proposal](proposal.md).

## Decisions

### `commitBatch`: one transaction, queue entries included

`MailAutomation.commitBatch` replaces steps 2 to 5. Before the transaction it prepares, without
writing: each run's text (`ruleNewMailText`) and a `jobId` (`NodeCrypto.randomUUID()`) per picked
rule that still exists, is on new mail and covers the account, and the Reply Later rows
(`ReplyLater.prepare`: headers, subject, sender) for the newest 10 reply drafts of the batch. Then,
holding `AgentStore`'s `queueLock` first and the transaction second:

1. `UPDATE mailboxes SET automation_uid = :past WHERE id = :mailbox AND automation_uid = :from
   AND uid_validity IS :validity RETURNING id` (`MailStore.setAutomationUid` now returns whether
   it moved). Zero rows writes nothing else. The step returns "more", and the next step plans
   again from the stored labels and picks, without an agent turn.
2. `automation_handled` upserts, as `markHandled` does today.
3. The rule thread is looked up inside the transaction; a missing one is inserted with the
   provider that triaged. A queue entry `{ id, jobId, text, run, createdAt }` is appended to the
   thread's `queue_json` (`AgentStore.enqueueJob`) unless an entry with that `jobId` is already
   there.
4. Reply drafts: the `ReplyLater.write` part of adding (find or insert the entry, add its
   headers) and `ReplyLaterStore.setAutoDraftPending` (`draft_auto = 1`), which only sets
   conversations without a pending draft. Across the steps of one check at most the 10 newest
   stay pending: for the older ones of the same check, an entry this check created is removed
   from Reply Later again and an entry that was already there loses its automatic pending draft.
   Both only apply while the draft is still the automatic pending one (`draft_auto = 1`); an entry
   the user acted on in between stays as the user left it. This keeps today's behavior, where
   only the 10 newest reach Reply Later at all.

After the commit: `AgentThreads.startQueued(threadId, { newMailOnly: true })` and
`AgentThreads.queueChanged` per thread, then `ReplyLater.watchSent`, `check` and `changed` when
drafts were added. At the end of the check the pending drafts go to `ReplyDrafts.queueAutomatic`,
which queues them with the usage guard, as today. If either is lost, startup picks them up from
the database (below).

Cursor-only moves keep using `setAutomationUid` directly (automatic triage off, nothing to
triage). The 3-failed-turns path moves the cursor through `commitBatch` with no handled ids, runs
or drafts.

The lock order, `queueLock` then the transaction, is fixed. Every other `queueLock` holder only
runs plain statements, so no fiber can hold the connection while it waits for `queueLock`.

A rule that was deleted between the triage turn and the commit gets no entry, and its messages
count as handled without a run, as an unknown rule does today. `MailRules.runOnNewMail` and its
catch-and-log are removed. A failure inside the transaction fails the check, nothing is committed
and the next check retries.

No `automation_jobs` table is needed. The queue entry is the durable hand-off, and its `jobId` is
the identity that the outcome and phase 4b refer to.

### Job ids and outcomes on the thread items

| Contract | Change |
| --- | --- |
| `QueuedMessage` | optional `jobId` |
| `UserMessage` item | optional `jobId`, optional `outcome`: `succeeded`, `failed` or `cancelled` |
| `Notice` item | optional `jobId`, optional `outcome`: `skipped` or `cancelled` |

| Event in `AgentThreads` | Written |
| --- | --- |
| `recordUserMessage` for an entry with `jobId` | the `UserMessage` carries the `jobId` |
| turn `onSuccess` | `outcome: succeeded` on that `UserMessage`, then the thread status |
| turn error | `outcome: failed`, then the status |
| user stop (`interrupt`, "Stopped") | `outcome: cancelled`, then the status |
| `threads.unqueue` of an entry with `jobId` | a `Notice` "Removed from the queue" with `outcome: cancelled` |
| `threads.sendQueued` | the entry starts now and keeps its `jobId` |
| `takeNextUnlocked` skips the entry | the existing skip `Notice` with `jobId` and `outcome: skipped` |
| `takeNextUnlocked` takes the entry | `AgentStore.takeQueued`: removes the entry, records the `UserMessage` and marks the thread running in one transaction under `queueLock`, so a crash cannot drop a taken entry before it is recorded |
| `release` (a stop without a running turn) | `outcome: cancelled` on the last `UserMessage` with a `jobId`, then the status |
| `retry` of a run with an outcome | the outcome is removed first, so the new run records its own |
| recovery finds the run's messages gone | its `Notice` with `jobId` and `outcome: skipped` |
| cut off by shutdown | nothing; recovery restarts it |

Each write uses `putItem`, which updates by item id. The outcome is written on the last
`UserMessage` of the thread when it carries the turn's `jobId` and has no outcome yet, so a second
write for the same run is a no-op. The outcome goes in before the status, so a crash between them
leaves a thread that looks interrupted but whose last run has an outcome. `resumeInterrupted`
skips it. `enqueue` and `enqueueFirst` return the queued entry instead of adding a `jobId` that is
already queued. `AgentThreads.runEnded` streams `{ jobId, threadId, outcome }` (`EndedRun`) after
each write, for phase 4b. The contracts add `RunOutcome` for its type.

### Every rule pick is stored

Migration `0026_durable_handoff`:

```sql
CREATE TABLE triage_rule_picks (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL,
  picked_at TEXT NOT NULL
);
ALTER TABLE reply_later ADD COLUMN draft_auto INTEGER NOT NULL DEFAULT 0;
```

`askLocked` writes a pick for every entry with `needsRule` that has no label row, including the
empty rule id that means "no rule", in the transaction that saves the labels
(`MailStore.saveTriageAnswers`, which replaces `saveTriageRules`). `plan` reads
`coalesce(message_triage.rule_id, triage_rule_picks.rule_id)` (`MailStore.rulePicksAmong`).
Entries with a label row keep using `message_triage.rule_id`, also when they are asked without a
label (mail that moved to The Feed after it was labelled).

### Drafts survive a restart

`ReplyDrafts` no longer calls `clearPendingDrafts(null)` at startup. It queues every pending
draft again with its stored provider (`ReplyLaterStore.pendingDrafts`). Drafts with
`draft_auto = 1` get the usage guard, as `draftFor` gave them. User-requested drafts start
without it; `setDraftPending` resets `draft_auto` to 0. The guard now lives in `ReplyDrafts`
(`queueAutomatic`), which `MailAutomation` calls at the end of a check, and `draft` loses its
`unless` option. When the provider's usage was not checked yet since the start, the guard refreshes
it first, so a draft queued again at startup is held by a window that is already full. Leaving
Focus & Reply still drops queued drafts.

### Per-account automation, one triage turn at a time

`lock` becomes one `Semaphore` per account, created on first use. The state it protects is per
account: the inbox cursor, `failedTurns` by mailbox and the check's draft list.
`clearAutomationUids` takes every account's lock in account-id order. `forgetRemoved` gets its own
lock. `working` in `AutomationReport` becomes a count of checks in a turn; `Environment` reports
working while it is above 0. `commitBatch`'s compare-and-set on the cursor protects against any
remaining interleaving.

A lock per account alone would not let checks overlap: the mail event loop and the recheck timer
ran each check inline, one after the other. Both now request a check per account instead. A
request forks the account's check unless one runs; a request during a running check makes it
run once more when it ends, so a burst of events costs at most one extra check per account.

The `MailTriage` semaphore stays global, on purpose. It runs at most one triage turn at a time on
the user's subscription. It also holds the "One triage turn per message" guarantee, because
`plan` reruns inside it, and it covers the manual triage run, which spans all inboxes. Account B
therefore still waits for at most one triage turn of account A (3 minutes at worst), not for A's
whole check. Phase 4b's deadline bounds what the user sees.

### Startup order

1. `resumeInterrupted`, skipping runs whose outcome is recorded.
2. `resumeHeld` for every rule thread, so entries committed just before a crash start. `MailRules`
   runs it in its startup fiber after the interrupted threads started.
3. `ReplyDrafts` queues pending drafts again. It does so when its own layer starts, which is before
   `MailRules`; drafts and rule runs do not depend on each other, so the order between them does
   not matter.
4. Automation starts its checks. Stored labels and picks keep it from asking the agent again for
   mail above the cursor.

## Risks / Trade-offs

- **A run that ended without its outcome write runs again** → only when the outcome write itself is
  cut off. That is the remaining at-least-once window, the same as today's interrupted runs.
- **The queue lock is held during a transaction** → the transaction holds only cursor, handled,
  queue and Reply Later writes, with no provider or agent call.
- **Triage turns stay serialized across accounts** → accepted for the subscription and the
  one-turn-per-message guarantee. Stated in the spec.
- **Requeued drafts after a long downtime** → automatic ones pass the usage guard again.

## Migration Plan

`0026_durable_handoff` is additive. Existing queue entries have no `jobId` and behave as before.
Existing label rows keep their `rule_id`. Drafts that were pending at the upgrade are queued again
on first start. An older build ignores the new table, the column and the optional fields: queue
JSON and items decode with excess keys dropped. Task 1.1 checks that.

## Open Questions

None.
