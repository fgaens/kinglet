## 1. Contracts

- [x] 1.1 `senders.ts`: `SenderDestination`, labels, `destinationForCategory`, `SenderInfo`, `SenderBundle`, `DestinationSummary`, inputs and `SenderError`
- [x] 1.2 Scopes `destination` and `sender`; `screener.decide` optional destination; `MailEvent` `SendersChanged`
- [x] 1.3 RPCs `senders.summary|list|bundles|setDestination|suggest`, `messages.markAllRead`

## 2. Server

- [x] 2.1 Migration `0012_sender_destinations`: rebuild `senders` with nullable decision, `destination`, `destination_at`
- [x] 2.2 `SenderStore`: NULL decision handled by grandfathering and automatic decisions; destination writes, summary, bundles, sender list, destination filter helpers, unsuggested senders without destination
- [x] 2.3 `MailStore`: Imbox / destination / sender scopes, counts against inbox mail, triage limited to Imbox mail
- [x] 2.4 `MailScreener.decide` with destination; `SenderDestinations` service (set, list, summary, bundles); `SendersChanged` events
- [x] 2.5 `SenderSuggestions.runForDestinations`
- [x] 2.6 Notifier skips non-Imbox senders; `messages.markAllRead`; load older for the new scopes
- [x] 2.7 MCP tools `list_senders` and `set_sender_destination`
- [x] 2.8 Tests: defaults, Imbox vs account inbox, bundles, Screener allow with destination, move sender past/future, notifications, triage skip, suggestions, MCP approval, migration from `0011`

## 3. Web

- [x] 3.1 State: sender atoms, scope keys, `SendersChanged` invalidation
- [x] 3.2 Sidebar: Imbox, The Feed, Paper Trail with unread counts
- [x] 3.3 `FeedView` (wide reading view, inline open, Mark all as read) and `PaperTrailView` (bundles)
- [x] 3.4 "Move sender to" menu in the reader toolbar and the `d` shortcut
- [x] 3.5 Screener: Allow menu with preselected destination, batch actions per destination
- [x] 3.6 Settings Destinations section: counts, suggestions to review, searchable sender list
- [x] 3.7 Tests: batch mapping, preselection, bundles, Feed, move-sender menu, settings section, shortcuts

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` (and `pnpm test:it` with Docker) pass
- [x] 4.2 Run against a temporary `KINGLET_HOME` on port 4873 with fictional senders and screenshot the Imbox, The Feed, Paper Trail bundles and the Screener allow menu
