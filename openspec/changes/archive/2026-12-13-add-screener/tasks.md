## 1. Contracts

- [x] 1.1 `settings.ts`: `ServerSettings` with decoding defaults, `DEFAULT_SERVER_SETTINGS`, `ServerSettingsPatch`, `SettingsError`
- [x] 1.2 `screener.ts`: decisions, categories and labels, `ScreenedSender`, `ScreenerSummary`, `ScreenerError`, `normalizeSender`
- [x] 1.3 RPCs `settings.get|update|events`, `screener.senders|summary|decide|suggest`; `MailEvent` `ScreenerChanged`

## 2. Server

- [x] 2.1 `settings/ServerSettings.ts`: load with fallback, strip defaults, atomic write, events
- [x] 2.2 Migration `0011_screener`: `messages.sender` + backfill + index, `senders`, `screener_marks`
- [x] 2.3 Store: sender on insert, screening queries, visibility filter for inbox scopes, hidden unread counts, triage skips hidden mail
- [x] 2.4 `createFolder` on `MailConnection` (imapflow `mailboxCreate`) and the fake server
- [x] 2.5 `MailScreener`: grandfathering, marks, bypass rules, decide, Screened Out move and move back, settings transitions
- [x] 2.6 `MailComposer` records recipients as contacted
- [x] 2.7 Notifier skips pending and denied senders
- [x] 2.8 `OneShotTurns` service shared by triage; `SenderSuggestions` + `screenerPrompt`
- [x] 2.9 MCP tools `list_pending_senders` and `screen_sender`
- [x] 2.10 RPC handlers
- [x] 2.11 Tests: settings store, grandfathering, bypass, hiding/listing, decisions, IMAP move, notifications, suggestion parsing, MCP tools

## 3. Web

- [x] 3.1 Settings and screener state, event invalidation
- [x] 3.2 Sidebar entries Screener (pending count) and Screened out
- [x] 3.3 `ScreenerView`: sender cards, samples open the reader, suggestions and batch actions
- [x] 3.4 Settings `ScreenerSection` with toggles, explanation and grandfathered count
- [x] 3.5 Shortcuts `j`/`k`/`y`/`n` in the Screener views
- [x] 3.6 Tests: shortcuts, Screener section, sender cards

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` pass
- [x] 4.2 Run against a temporary `KINGLET_HOME` on port 4873 with fictional senders and screenshot the Screener view and the Settings section
