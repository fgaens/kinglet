## Why

The [background host](../add-background-mail-host/proposal.md) processes mail with no window open
and [device pairing](../add-device-pairing/proposal.md) lets a second device read it. What either
shows is still the raw arrival. Sync commits the headers and the Inbox lists them at once.
[`Notifier`](../../../apps/server/src/notifications/Notifier.ts) and
[`MailAutomation`](../../../apps/server/src/agents/MailAutomation.ts) react to the same
`MessagesChanged` without knowing about each other. A newsletter that a rule archives flashes in
the Inbox and its unread count and, under the default policy, raises an alert first. Phase 4 of the
[linked mail host](../../ideas/linked-mail-host.md) ties the Inbox, its counts and new-mail alerts
to the actual outcome of each automation run, with a bounded wait. It builds on
[`add-durable-mail-handoff`](../add-durable-mail-handoff/proposal.md), which makes that outcome
durable and identifiable by job id.

## What Changes

- **Arrival records.** A message is an arrival when its inbox was synced before with the same
  UIDVALIDITY and its UID is at or above the `uid_next` of the previous pass. Sync records it in the
  transaction that stores its headers. This includes the first message into an empty inbox and
  excludes first syncs, history, search results and rebuilt inboxes.
- **Who waits.** While automatic triage is on, an unread arrival waits when automation can still
  move or label it: a rule on new mail covers its account, or the Smart policy needs its label.
  Every other arrival is released when it is recorded. There is no setting. This applies to every
  client, not only linked ones, so the host's window, a second Mac and later the phone show one
  Inbox and one unread count.
- **Release.** An arrival is released when triage answered without a rule, when its rule run ends,
  or 60 seconds after it was stored, whichever comes first. Reply mail is released when triage
  answers. Its draft fills in later.
- **One alert decision.** `decideAlert` decides each released arrival once, from the message's
  current location, flags and snooze, under the existing policy. Alerts are at most once. Mail a
  rule moved, snoozed or marked read is never announced. A decision made more than 5 minutes after
  storing is quiet, and copies of one mail in two accounts give one alert.
- **Processed Inbox.** Inbox scopes, unread counts, sender bundles and Mark all as read skip
  unreleased mail. A per-client **Show** toggle lists it. **Sorting 2 messages** names the hold:
  `noAgent`, `usageLimit`, `agentError`, `approval` or `busy`.
- **Opening an alert** finds the message where it is now, or says where a rule moved it, for
  example "Moved to Archive by Newsletters".
- **Health** gains delivery numbers in its JSON: pending, sorting, last processed, and for the last
  7 days arrivals, releases by the deadline, mail a rule moved after announcing it, and the median
  wait.

## Non-goals

- The mobile web client, Web Push and push subscriptions (phases 5 and 7). This change leaves room
  for them.
- A setting to turn the wait off, a user-configurable wait and a per-device mode.
- Showing delivery numbers in Settings.
- Holding mail in other mail apps or any provider-side staging folder.
- Rechecking queued runs against the user's later actions, and withdrawing a shown notification.
- Dropping a run on new mail that waits for the usage guard. The wait ends for the Inbox, not for
  the run.

## Capabilities

### New Capabilities

- `mail-delivery` — arrival records and their states, who waits, release, the 60-second deadline
  and holds, the processed Inbox and counts, the Sorting status, opening an alert, the same view on
  every client and recovery at startup.

### Modified Capabilities

- `notifications` — new-mail alerts are decided once per arrival by `decideAlert`, at most once,
  quiet when stale or duplicated, and Smart's 60 seconds count from storing.
- `host-environments` — health gains the delivery numbers. This capability comes from the
  unarchived `add-mail-host-environments` change.

## Impact

- `apps/server`: migration `0027_mail_delivery` adds `mail_arrivals`. A new `MailArrivals`
  store service records arrivals and owns `decideAlert`; a new `MailDelivery` service owns
  admission, the deadline worker and recovery. `Notifier` loses
  `checkInbox`, its watermarks and `notifySmart`. `MailStore.upsertHeaders`, the inbox filters,
  `MailAutomation.commitBatch` (from 4a), `MailActions` and `Environment` change.
- `packages/contracts`: `messages.list` gains `pending` in its input and `pending` and `sorting` in
  its result; `MailEvent` gains `DeliveryChanged`; `EnvironmentHealth` gains `delivery`; a new
  `messages.locate` RPC, classified `mail`.
- `apps/web`: the Sorting line, Show toggle and row badge, `DeliveryChanged` invalidation and
  notification clicks through `messages.locate`.
- `apps/desktop`: no change. Paired devices get the same view through `mail` RPCs.
- Behaviour change for users who already have automatic triage with a rule on new mail or the Smart
  policy: their new mail appears up to 60 seconds later, already sorted.
