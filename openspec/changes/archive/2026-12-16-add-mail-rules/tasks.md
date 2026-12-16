## 1. Contracts

- [x] 1.1 Add `MailRule` and `assistant.rules` to the settings and their patch (limits, unique names); verify with tests for each scenario in `specs/server-settings/spec.md`
- [x] 1.2 Add `RuleScope`, the optional `run` on `QueuedMessage` and `UserMessage`, the rule id on `AssistantThread` and the RPC `rules.run`; verify that stored conversations without them still decode

## 2. Server

- [x] 2.1 Add `since` and `until` to `search_messages`; verify with a test that pages through messages with equal dates
- [x] 2.2 Add `MailSync.loadBackTo`; verify with tests for an unsynced folder, more than 500 messages and a connection that fails
- [x] 2.3 Add the `rule` caller in `AgentMcp` and `McpRoute` and let `approved` treat it as a level; verify with tests for every level, `send_email`, `ask_user`, a `mail` unsubscribe target and mail already in Trash
- [x] 2.4 Check the scope in the message and sender tools; verify with tests for another folder, an older message, an unrelated sender, and Reply Later and Waiting outside the scope
- [x] 2.5 Add the migration for `threads.rule_id` and run support in `AgentThreads` (fresh session, queue, retry, declining the CLI's own requests); verify with tests for a waiting run, a retry, a typed message and a deleted conversation
- [x] 2.6 Add `rulePrompt.ts` and `MailRules.run`; verify with tests for a rule edited, renamed or deleted while a run waits and for an account that is not covered

## 3. Web

- [x] 3.1 Add the Rules list and editor to the Automation block; verify with component tests for add, edit, delete and a refused save
- [x] 3.2 Add the Run dialog; verify with component tests for the offered folders, the loading state and a missing agent
- [x] 3.3 Show runs in the assistant panel with what they were started on; verify with a component test

## 4. Docs

- [x] 4.1 Add a "Rules" section to `README.md` with one example; verify its level names match Settings

## 5. Verification

- [x] 5.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:it`
- [ ] 5.2 Smoke test with a real agent CLI and real mail: run a Clean up rule on one folder, check Trash and the conversation, and check that the rule cannot send mail (the same flow is covered with the fake agent and fake mail server in `apps/server/test/rules.test.ts`)
