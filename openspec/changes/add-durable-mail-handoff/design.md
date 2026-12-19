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
writing: the rule thread for each picked rule (an existing one, or a new one with the provider
that triaged), each run's text (`ruleNewMailText`), a `jobId` (`NodeCrypto.randomUUID()`) per
picked rule, and the Reply Later rows for reply drafts. Then, holding `AgentStore`'s `queueLock`
first and the transaction second:

1. `UPDATE mailboxes SET automation_uid = :past WHERE id = :mailbox AND automation_uid = :from
   AND uid_validity IS :validity`. Zero rows rolls back the whole batch. The next step plans again
   from the stored labels and picks, without an agent turn.
2. `automation_handled` upserts, as `markHandled` does today.
3. A missing rule thread is inserted. A queue entry `{ id, jobId, text, run, createdAt }` is
   appended to the thread's `queue_json` unless an entry with that `jobId` is already there.
4. Reply drafts: the `ReplyLater.addOne` writes and `setDraftPending` with `draft_auto = 1`, for
   conversations without a pending draft. Across the steps of one check at most the 10 newest
   stay pending; the commit clears older automatic pending drafts of the same check.

After the commit: `AgentThreads.startQueued(threadId, { newMailOnly: true })` per thread, and at
the end of the check the pending drafts go to `ReplyDrafts`' in-memory queue with the usage guard,
as today. If either is lost, startup picks them up from the database (below).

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
| cut off by shutdown | nothing; recovery restarts it |

Each write uses `putItem`, which updates by item id. The outcome goes in before the status, so a
crash between them leaves a thread that looks interrupted but whose last run has an outcome.
`resumeInterrupted` skips it. `enqueue` and `enqueueFirst` refuse a `jobId` that is already queued.
`AgentThreads.runEnded` streams `{ jobId, threadId, outcome }` after each write, for phase 4b.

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
empty rule id that means "no rule", in the transaction that saves the labels. `plan` reads
`coalesce(message_triage.rule_id, triage_rule_picks.rule_id)`. Labelled entries keep using
`message_triage.rule_id`.

### Drafts survive a restart

`ReplyDrafts` no longer calls `clearPendingDrafts(null)` at startup. It queues every pending
draft again with its stored provider. Drafts with `draft_auto = 1` get the usage guard, as
`draftFor` gives them today. User-requested drafts start without it. Leaving Focus & Reply still
drops queued drafts.

### Per-account automation, one triage turn at a time

`lock` becomes one `Semaphore` per account, created on first use. The state it protects is per
account: the inbox cursor, `failedTurns` by mailbox and the check's draft list.
`clearAutomationUids` takes every account's lock in account-id order. `forgetRemoved` gets its own
lock. `working` becomes a count of checks in a turn. `commitBatch`'s compare-and-set on the cursor
protects against any remaining interleaving.

The `MailTriage` semaphore stays global, on purpose. It runs at most one triage turn at a time on
the user's subscription. It also holds the "One triage turn per message" guarantee, because
`plan` reruns inside it, and it covers the manual triage run, which spans all inboxes. Account B
therefore still waits for at most one triage turn of account A (3 minutes at worst), not for A's
whole check. Phase 4b's deadline bounds what the user sees.

### Startup order

1. `resumeInterrupted`, skipping runs whose outcome is recorded.
2. `resumeHeld` for every rule thread, so entries committed just before a crash start.
3. `ReplyDrafts` queues pending drafts again.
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
