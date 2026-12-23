## 1. Contracts

- [x] 1.1 Add optional `jobId` to `QueuedMessage` and optional `jobId` and `outcome` to the
  `UserMessage` and `Notice` items. Test round-trips in `agents.test.ts`, that queue JSON and items
  without the fields still decode, and that JSON with them decodes on the old schemas (rollback).

## 2. Server

- [x] 2.1 Add migration `0026_durable_handoff` and store every rule pick in `MailTriage.askLocked`;
  `plan` reads both sources. Test in `triage.test.ts` and `rulesOnNewMail.test.ts`: a pick for a
  Feed, a Paper Trail and a screened candidate is stored, the empty pick means "no rule", and
  planning again asks no agent turn for any of them.
- [x] 2.2 Add the transactional enqueue with job-id dedupe to `AgentStore`, expose `queueLock`, and
  refuse a duplicate `jobId` in `enqueue` and `enqueueFirst`. Test in `queue.test.ts`, including a
  concurrent `updateQueue` while a transaction holds the lock, which loses no entry.
- [x] 2.3 Add `MailAutomation.commitBatch` and replace `moveTo`, `markHandled`, `runOnNewMail` and
  the in-memory draft list in `step`. Remove `MailRules.runOnNewMail`. Test in
  `rulesOnNewMail.test.ts` and `automation.test.ts`: one transaction for cursor, handled ids, queue
  entries and drafts, checked by failing the last statement and finding nothing written; a cursor
  mismatch commits nothing and replans without a turn; a rule deleted before the commit; a crash
  injected before and after the commit; the 3-failed-turns path; and the 10-newest-drafts limit
  across two steps of one check.
- [x] 2.4 Record outcomes in `AgentThreads` before the status, carry `jobId` through
  `recordUserMessage`, `sendQueued`, `unqueue` and skips, skip ended runs in `resumeInterrupted`,
  and add `runEnded`. Test in `queue.test.ts` and `rules.test.ts`: `succeeded`, `failed`,
  `cancelled` on stop and on unqueue, `skipped` on a deleted rule, nothing on shutdown, a crash
  between the outcome and the status not repeating the run, and one `runEnded` per outcome.
- [x] 2.5 Queue pending drafts again at startup instead of `clearPendingDrafts(null)`, with the
  usage guard for `draft_auto` drafts. Test in `replyLater.test.ts`: a restart with a pending
  automatic draft, with a pending user draft, and while the guard pauses.
- [x] 2.6 Make the automation lock per account, `working` a count, and run `resumeHeld` at startup.
  Test in `automation.test.ts`: two accounts where the second's check starts after the first's
  current turn and not after its whole check, still one triage turn at a time, and turning
  automatic triage on while both check.

## 3. Documentation and verification

- [x] 3.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test`, `pnpm test:it` and
  `openspec validate add-durable-mail-handoff --strict`. On a background host with a Feed rule on
  new mail, kill the host (`kill -9`) right after the triage turn and again right after the
  commit, and check that the rule runs exactly once each time and the log shows one triage turn.
