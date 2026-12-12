## Context

Mail sync publishes `MessagesChanged` without saying which messages are new, and agent threads
publish `ThreadsChanged` without the old status. Both streams are in-process PubSubs.

## Decisions

### New mail is detected with a UID watermark per inbox

The `Notifier` keeps the highest inbox UID it has seen per inbox. On `MessagesChanged` it loads
inbox messages above that UID, moves the watermark, and notifies the unread ones that are not in
a muted conversation. Loading older mail adds lower UIDs, so it never notifies. Watermarks start
from the database when the server starts; an inbox first seen later (a new account) sets its
watermark without notifying, so adding an account does not flood the user. Watermarks are kept
in memory: mail that arrives while the server is down is not announced, and no client would be
listening at startup anyway.

### Assistant attention is a status transition

The `Notifier` remembers each thread's status and on `ThreadsChanged` compares it with the
stored one:

| From | To | Reason |
|---|---|---|
| running or awaitingApproval | idle | finished |
| anything else | awaitingApproval | approval |
| running or awaitingApproval | error | failed |

### Showing is the client's job

The server always streams notifications. The browser shows one only when the user turned them
on (stored in `localStorage`, so per browser), permission is granted, and the window is hidden
or unfocused. Up to three new messages show one notification each; more collapse into "N new
messages". The pure `notificationContent` function builds titles and bodies so it can be tested
in contracts.

## Risks

- A message whose UID is below the watermark after a UIDVALIDITY reset is not announced until
  UIDs pass the old watermark. Rare, and only a missed notification.
