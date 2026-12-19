## Why

When a rule archives, deletes or screens out mail after Kinglet announced it, the alert stays on
screen. The user taps "Weekly digest", and the reader says "Moved to Archive". The rule already
decided the message did not need them, so the alert should go away.
[`add-processed-mail-delivery`](../add-processed-mail-delivery/design.md) only counted these as
`movedAfterAlert`. This change withdraws the alert as well.

## What Changes

- When a rule's run on new mail moves, deletes or screens out a message whose arrival was
  announced, the host publishes an `AlertWithdrawn` notification with that message's id.
- Every client that shows a desktop notification for that message closes it. A notification that
  lists several messages ("4 new messages") stays.
- An alert decided while the rule is already moving the message is not sent at all.
- Paired devices without `assistant` receive `AlertWithdrawn`, as they receive `NewMail`.
- Health counts screened-out mail as moved after the alert too.

## Non-goals

- Withdrawing when the user moves, reads or deletes the message. Doing it for actions in Kinglet
  is a good next change and can reuse `AlertWithdrawn`. Actions in other mail apps stay out.
- `set_sender_destination`. It changes where the sender's mail shows, not where it is stored.
- Closing notifications shown before the page was reloaded. A page cannot find them again.
- Push notifications. Phase 7 carries `AlertWithdrawn` to the service worker.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `notifications` — an announced message that a rule moves loses its desktop notification.

## Impact

- `packages/contracts`: `AlertWithdrawn` in `AppNotification`.
- `apps/server`: `MailArrivals.markMovedByJob` matches like `located`, returns the announced
  arrivals it marked and publishes `AlertWithdrawn` on the arrivals stream; `publish` drops
  arrivals already moved; `screen_sender` marks what it moves; `notifications.events` passes
  `AlertWithdrawn` to mail-only devices.
- `apps/web`: `useDesktopNotifications` keeps the notifications it shows by tag and closes
  `message:<id>` on `AlertWithdrawn`.
- No migration.
