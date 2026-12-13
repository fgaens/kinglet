## 1. Contracts

- [x] 1.1 `senders.ts`: `SenderNotify`, labels, `SenderInfo.notify`, `SenderListInput.customNotify`, `SetNotifyInput`
- [x] 1.2 `conversations.ts`: `WatchedConversation`; `MailEvent` `WatchedChanged`
- [x] 1.3 `settings.ts`: `NotificationSettings` (`newMail`, `assistant`), patch and deep merge
- [x] 1.4 `notifications.ts`: `NewMailItem.reason`, body with reason
- [x] 1.5 RPCs `senders.setNotify`, `conversations.watch|unwatch|watched`

## 2. Server

- [x] 2.1 Migration `0014_contact_notifications`: `senders.notify`, `notify_at`, `watched_conversations`, `watched_message_ids`
- [x] 2.2 `SenderStore`: notify writes, preference lookup, list with `notify` and `customNotify`
- [x] 2.3 `MailStore` watched conversation queries; `MailWatch` service (watch, unwatch, list, matchAmong)
- [x] 2.4 Pure `newMailVerdict` / `smartVerdict`
- [x] 2.5 `MailTriage.labelsFor` (reuse stored labels, first available agent, shared semaphore)
- [x] 2.6 `Notifier`: policy, watched conversations, smart mode with timeout and fallback, assistant type filter
- [x] 2.7 MCP `set_sender_notifications`, `notify` in `list_senders`
- [x] 2.8 Tests: policy matrix, Notifier end to end (always, never, selected, watched, muted wins), smart mode (label, skip, reuse, timeout, failure, no agent), assistant type switches, settings defaults and patch, MCP approval, migration from `0013`

## 3. Web

- [x] 3.1 State: notify and watch atoms, `useDeviceNotifications` shared by the bell and Settings
- [x] 3.2 Reader notify menu (sender preference and "Notify me about replies")
- [x] 3.3 Destinations list notify picker
- [x] 3.4 Settings Notifications section and route
- [x] 3.5 Tests: section form, notify menu, device switch reading the stored value, settings route

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` and `pnpm test:it` pass
- [x] 4.2 Run against a temporary `KINGLET_HOME` on port 4873 with fictional mail and screenshot the Notifications section and the reader notify menu
