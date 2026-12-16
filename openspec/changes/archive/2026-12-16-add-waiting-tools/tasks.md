## 1. Server

- [x] 1.1 Add the migration for `follow_ups.added_at` and the date bound in `markRepliedFollowUps`; verify with store tests for an older reply, a newer reply and an entry without `added_at`
- [x] 1.2 Add `MailFollowUps.add` (Sent folders only, move the reminder when already waiting, newest earlier reply); verify with a test for each scenario in `specs/mail-follow-ups/spec.md`
- [x] 1.3 Add `followUpDays` to `send_email`, its approval text and the call to `MailComposer.send`; verify with tests for approved, declined and out of range
- [x] 1.4 Add `list_waiting`, `add_to_waiting` and `remove_from_waiting`; verify with tests for approval and for `read` and `triage` tokens
- [x] 1.5 Sync an unsynced folder before `search_messages` searches it; verify with tests for a first sync, a failure and the 30 second limit

## 2. Docs

- [x] 2.1 Add Waiting to the access level table in `README.md`; verify the table names every list the levels cover

## 3. Verification

- [x] 3.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:it`
- [ ] 3.2 Smoke test: ask the assistant to put a mail sent from another app in Waiting and check that it is listed
