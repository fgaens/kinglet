## Context

`MailArrivals.decideAlert` writes `alert = 'announce'` in a transaction. `MailArrivals.publish`
then sends `NewMail` on the arrivals stream with the id `located` found for each arrival: the
stored `message_id`, or a message with the same Message-ID header in that mailbox. A rule run that
moves or deletes mail calls `markMovedByJob`, which sets `moved_by_job = 1` for that job's
arrivals. Clients show one desktop notification per message, tagged `message:<id>`, or one summary
tagged `new-mail` for four or more messages.

## Goals / Non-Goals

**Goals:** close the per-message notification on every connected client once a rule moves the
message after its alert, and never announce a message the rule is already moving.

**Non-Goals:** withdrawing for user actions; finding notifications after a reload; push.

## Decisions

### Withdraw from the rule's move, not from sync

`markMovedByJob(jobId, messageIds)` marks the job's arrivals that match a moved id the way
`located` matches: by `message_id`, or by `message_id_header` within the arrival's mailbox. For
the marked arrivals with `alert = 'announce'` it publishes
`{ _tag: "AlertWithdrawn", messageIds }` with the moved ids. Those are the ids the client tagged:
both the alert and the rule read the message's current id.

Only the rule's own job counts, the same set `movedAfterAlert` counts. A rule call without a job is
not a run on new mail and has no alerts to withdraw.

*Alternative:* watch sync for announced messages that leave the Inbox. That also withdraws for the
user's own moves in other apps, which is a separate decision, and fires a sync interval later.

### Screening out counts

`screen_sender` with `deny` moves the sender's mail when "move screened out" is on. The tool calls
`movedByRun` with the messages it moved, so it withdraws and counts like `move_messages`.

### One stream, one lock

`NewMail` is sent after the decision commits. A rule could mark the message in between, and its
`AlertWithdrawn` would then reach clients before the `NewMail` it should close. So:

- `AlertWithdrawn` goes on the arrivals stream, the one `NewMail` uses, not on `Notifier`'s.
- `publish` and `markMovedByJob` take one semaphore in `MailArrivals`.
- `publish` drops items whose arrival has `moved_by_job = 1`.

Either the move comes first and the alert is never sent, or the alert comes first and the
withdrawal follows it on the same stream.

### Clients close what they still hold

`useDesktopNotifications` keeps `Map<tag, Notification>`. It adds each notification it shows,
removes it on `close` and on click, and on `AlertWithdrawn` closes and removes `message:<id>` for
each id. `notificationContent` returns nothing for `AlertWithdrawn`. A `new-mail` summary stays
open: it names other messages too.

The `Notification` API has no lookup by tag outside a service worker, so a reload forgets earlier
notifications. Phase 6 shows notifications from the service worker and closes them with
`registration.getNotifications({ tag })`.

### Mail-only devices

`notifications.events` passes `NewMail` and `AlertWithdrawn` to a device without `assistant`.
`AlertWithdrawn` reveals only ids the device already received.

## Risks / Trade-offs

- **The client was offline when the rule moved the message** → the notification stays. Clicking it
  still opens the message where it is now.
- **Electron on macOS** → `close()` on an HTML5 notification should remove it from Notification
  Center. Checked by hand in task 3.1.

## Migration Plan

No schema change. Every client loads its web app from the host it talks to, so a client never
meets a host with a different `AppNotification`.
