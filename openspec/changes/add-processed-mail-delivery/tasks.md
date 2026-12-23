## 1. Prove ordering locally

- [x] 1.1 Add `test/support/delivery.ts`: a test app with `FakeMailServer`, a `FakeAgent` whose
  triage and rule turns wait on a gate the test opens, a short `DeliveryTimes` deadline on the
  real clock and a collector for `notifications.events`. Write `delivery.test.ts` with the idea document's first
  experiment as pending tests: a newsletter rule waiting behind another run with no flash, badge
  or alert before it archives; a second message released independently; and a crash after rule
  selection, a provider move, a timeout, a late result and a user stop.

## 2. Contracts

- [x] 2.1 Add `pending` (`"hide"` | `"show"`, optional) to `MessageListInput`, `pending` (count and
  latest deadline) and `sorting` (`{ messageId, hold }`) to `MessageListResult`, `DeliveryChanged`
  to `MailEvent`, `delivery` to `EnvironmentHealth`, the hold enum, and `messages.locate` with
  its `MessageLocation` result. Classify `messages.locate` as `mail`. Test round-trips, and that
  `rpcAccess.test.ts` keeps the exact local and assistant sets.

## 3. Server

- [x] 3.1 Add migration `0027_mail_delivery` and record arrivals in `upsertHeaders` by
  `uid >= uid_next` of the previous pass, inserting `waiting` or `done` + `immediate` per the "who
  waits" table. Test in `delivery.test.ts`: new mail, Inbox Zero through `fetchNewest`, none on a
  first sync, a UIDVALIDITY change (with `reset` of earlier pending ones), `loadOlder`,
  `loadBackTo` or `storeFound`, a found row made visible later, mail moved back to the Inbox,
  rows surviving a move and going with their account, and each row of the who-waits table.
- [x] 3.2 Extract `automationEligibility` and add `MailDelivery.admit(accountId, { hidden,
  denied })`. Test that each skip reason releases at once while a triage turn holds the automation
  lock and the triage semaphore, that `admit` starts no Screener pass or agent turn, and that `step`
  picks exactly the remaining arrivals.
- [x] 3.3 Extend 4a's `commitBatch` to move the batch's arrivals to `job` or `done` in the same
  transaction, releasing `done` ones, including reply mail with a queued draft. Add the
  admit-then-commit race test: whichever commits first wins, and the other changes nothing.
- [x] 3.4 Add the deadline worker: release at `deadline_at` with the hold table, the 24-hour
  expiry and pruning. Test release at 60 s while the agent, the automation lock, the triage
  semaphore and the rule thread are all blocked, each hold value including `approval`, and that an
  expired arrival leaves its queued run in place.
- [x] 3.5 Add `decideAlert` as the only writer of `alert`, consume `runEnded`, set `moved_by_job`
  from the job's MCP calls, and move `checkInbox` and `notifySmart` from `Notifier` into
  `MailDelivery`. Turn the 1.1 tests green. Test every check row of the design in order, `stale`
  after 5 minutes, `duplicate` by Message-ID across two accounts, one grouped `NewMail` per call,
  no second decision after a late result, Smart with automatic triage off, and that a write of
  `alert` outside `decideAlert` fails a guard test. Keep `notifications.test.ts` and
  `contactNotifications.test.ts` passing.
- [x] 3.6 Publish `DeliveryChanged` on release and late results. Test that it follows every
  release and `processed_at` update once, and that `MailAutomation` does not react to it.
- [x] 3.7 Hide unreleased rows in `visibleFilter`, `visibleInbox`, bundles and `markAllRead`,
  subtract the union of unreleased and Screener-hidden unread rows in `mailboxes.list`, and fill
  `pending` and `sorting`. Test in `mail.test.ts`, `destinations.test.ts`, `screener.test.ts` and
  `search.test.ts` the scope table of the design, a message both pending and hidden counted once,
  `pending: "show"`, and in `remoteSocket.test.ts` that a paired device gets the same lists and
  counts.
- [x] 3.8 Add `messages.locate`. Test found, moved by a rule with its name, moved by the user with
  no name, and gone, and that a device without `assistant` may call it.
- [x] 3.9 Add startup recovery. Test in `deliveryRestart.test.ts` every row of the recovery table,
  including a deadline passed while stopped with a stale alert, an outcome recorded before the stop,
  a cut-off run, and `unknown`.
- [x] 3.10 Add `delivery` to health and update the stream on pending changes. Test in
  `environment.test.ts` the counts, `waited`, the median, `movedAfterAlert` only for the job's own
  moves, an unchanged overall status, an update within two seconds of a release, and that body
  prefetch and triage leave a pending message unread on `FakeMailServer`.

## 4. Web

- [x] 4.1 Add the Sorting line with each hold text and the deadline time, the Show toggle above
  Inbox, The Feed, Paper Trail, sender and account inbox lists, and the row badge. Map
  `DeliveryChanged` to the `MessagesChanged` keys plus `mailboxes` and `senders`. Test each line of
  the design's status table and that Show changes only this client in a new `delivery.test.tsx`.
- [x] 4.2 Route new-mail notification clicks through `messages.locate` with the "Moved to … by …"
  and gone notes. Test in `notifications.test.tsx`, including a paired device without
  `assistant`.

## 5. Documentation and verification

- [x] 5.1 Document the wait, the holds, alerts at most once and what other mail apps still show in
  the README, and mark phase 4 done in `openspec/ideas/linked-mail-host.md`.
- [ ] 5.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test`, `pnpm test:it` and
  `openspec validate add-processed-mail-delivery --strict`. On a background host with automatic
  triage and an archive rule on new mail, with the host's window, the desktop app attached to the
  host and a paired browser open, send a newsletter and a question from a second address: the
  newsletter never shows and raises no alert, and the question shows with its reason in all three.
  Sign the agent out and see the release after a minute with "No agent is signed in". Restart the
  host during a rule run and see it run once. Click an alert for mail a rule moved afterwards.

## Outstanding checks

5.2 stays open for the desktop app attached to a background host, a host restart in the middle of a
rule run, and clicking an alert for mail a rule moved afterwards. Verified so far on the managed host
run from source: the newsletter never shows in the host's window or a paired browser and raises no
alert for two connected clients, the question shows with its reason in both windows, and mail is
released after 61 seconds without a signed-in agent. The paired browser went through a local TLS
proxy instead of Tailscale Serve.
