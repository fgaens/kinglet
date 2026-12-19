## Why

Phase 4 of the [linked mail host](../../ideas/linked-mail-host.md) makes the Inbox and alerts wait
for automation ([processed mail delivery](../add-processed-mail-delivery/proposal.md)). That only
works if the automation work it waits for cannot get lost. Today it can.
[`MailAutomation.step`](../../../apps/server/src/agents/MailAutomation.ts) moves the cursor and
marks the mail handled before the rule run is queued. A crash in between, or a failed
`runOnNewMail`, which is only logged, loses the run for good. Reply drafts are kept in memory until
the check ends, and `ReplyDrafts` clears every pending draft at startup. Rule picks for mail
without a label (The Feed, Paper Trail, screened mail) are never stored, so the next attempt asks
the agent again. Nothing records whether a run on new mail finished, so a run that completed just
before a stop starts again. This change fixes the hand-off on its own and ships first, with no
visible mode.

## What Changes

- **One commit per batch.** After a triage turn, the cursor, the handled Message-IDs, the queue
  entry of each picked rule run (written into `threads.queue_json`) and each automatic reply
  draft (added to Reply Later and marked pending) commit in one SQLite transaction. A cursor that
  moved meanwhile commits nothing.
- **Stable job ids.** Each queue entry of a run on new mail carries a `jobId`. The queue never holds
  two entries with the same id, also when interrupted-run recovery re-queues one.
- **Recorded outcome.** A run on new mail records `succeeded`, `failed`, `cancelled` or `skipped`
  on its thread items before the thread status changes. Recovery never restarts a run whose
  outcome is recorded.
- **Every rule pick is stored**, including picks for candidates without a label, so a crash after
  selection costs no second triage turn.
- **Drafts survive a restart.** Pending drafts are queued again at startup instead of cleared.
  Automatic ones pass the usage guard again.
- **Per-account automation.** One account's check no longer waits for another account's whole
  check. Triage turns stay one at a time.

## Non-goals

- Holding mail back from the Inbox or alerts, arrival records, the deadline and the Sorting line.
  Those are [`add-processed-mail-delivery`](../add-processed-mail-delivery/proposal.md).
- Rechecking a queued run against changes the user made meanwhile. The idea document lists it as
  later work.
- Changing what triage, rules or drafts may do, the usage guard, or the 3-failed-turns rule.
- Parallel triage turns.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `assistant-automation` — selected work commits together and survives a restart, and automation
  runs per account.
- `mail-rules` — runs on new mail carry a job id and record their outcome, and recovery skips runs
  that already ended.
- `reply-later` — pending drafts are queued again at startup instead of cleared.

## Impact

- `apps/server`: migration `0026_durable_handoff` adds `triage_rule_picks` and
  `reply_later.draft_auto`. `MailAutomation` gains `commitBatch`, a per-account lock and checks
  that run per account. `AgentStore` gains a transactional enqueue with job-id dedupe, a
  transactional take from the queue, and exposes its queue lock. `AgentThreads` records outcomes,
  skips ended runs on recovery and offers a `runEnded` stream. `MailTriage` stores every pick.
  `ReplyLater` splits adding into a read and a write so the write can join the commit.
  `ReplyDrafts` queues pending drafts again at startup and owns the usage guard of automatic
  drafts. `MailRules.runOnNewMail` is removed. `Environment` reads the automation's working count.
- `packages/contracts`: `QueuedMessage` gains an optional `jobId`. The `UserMessage` and `Notice`
  items gain optional `jobId` and `outcome` (`RunOutcome`). No RPC changes.
- `apps/web`, `apps/desktop`: no change.
