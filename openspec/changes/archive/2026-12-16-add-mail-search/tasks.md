## 1. Contracts

- [x] 1.1 Add the `search` scope to `MessageListScope` and the optional `search` state to `MessageListResult`; verify with a test that both decode and that a result without it still does

## 2. Server: mail in Kinglet

- [x] 2.1 Match Cc and accented capitals, and add the attachments filter, in `MailStore.searchMessages`; verify with store tests for both, `%`, `_` and several words, and that `search_messages` finds them too
- [x] 2.2 Serve the `search` scope in `messages.list` with places, Trash and Junk left out, paging and one row per message; verify with tests for each scenario in "Where to search", "Filters" and "One row per message"

## 3. Server: the mail server

- [x] 3.1 Add the migration for `messages.found` and leave found rows out of every query in the design's table; verify with one test per row of that table
- [x] 3.2 Add `search` to `MailConnection`, the IMAP adapter and the fake mail server; verify with integration tests for two words, an accented word and unread only
- [x] 3.3 Add `MailSearch` (folders, steps of 100, own connection, 60 second limit, UIDVALIDITY, removing vanished rows) and run it from `messages.loadOlder`; verify with a test for each scenario in `specs/mail-sync/spec.md`, "Search on the mail server" and "Failing server search"

## 4. Web

- [x] 4.1 Add the `search` scope to the list state, with a key that allows `|` in the text, and leave the search when its account is removed; verify with state tests
- [x] 4.2 Add the sidebar field, `/`, and the search view with its field, place and filters; verify with component tests for opening, returning to the earlier view, typing `/` in a reply and the empty hint
- [x] 4.3 Show the folder on results, and the state of the server search with "Search the mail server", "Find more" and failed accounts; verify with component tests for each state

## 5. Docs

- [x] 5.1 Add search and the `/` shortcut to `README.md`; verify the labels match the app

## 6. Verification

- [x] 6.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:it`
- [ ] 6.2 Smoke test on an iCloud and a Gmail account: find a message older than the loaded mail, archive it, and check that "Load older messages" in that folder shows no gap
