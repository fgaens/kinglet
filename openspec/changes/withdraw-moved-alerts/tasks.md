## 1. Host

- [ ] 1.1 Add `AlertWithdrawn { messageIds }` to `AppNotification` and return no content for it
  from `notificationContent`.
- [ ] 1.2 In `MailArrivals`, match `markMovedByJob` like `located`, publish `AlertWithdrawn` for
  the announced arrivals it marks, share one semaphore with `publish`, and drop moved arrivals in
  `publish`. Test a move after the alert (one `AlertWithdrawn`), a move between the decision and
  `publish` (no `NewMail` item, no withdrawal before it), a quiet arrival, a move by another job,
  and an arrival matched by its Message-ID header.
- [ ] 1.3 Call `movedByRun` from `screen_sender` with the messages a deny moved. Test that it
  withdraws and counts in `movedAfterAlert`.
- [ ] 1.4 Let `AlertWithdrawn` through `notifications.events` for a device without `assistant`.
  Test it in `remoteSocket.test.ts`.

## 2. Web

- [ ] 2.1 Keep shown notifications by tag in `useDesktopNotifications`, and close `message:<id>`
  on `AlertWithdrawn`. Test closing, a `new-mail` summary that stays, and a clicked notification
  that is no longer held.

## 3. Verification

- [ ] 3.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test` and
  `openspec validate withdraw-moved-alerts --strict`. In the desktop app with the window hidden,
  let a rule archive an announced message and see the notification leave Notification Center.
