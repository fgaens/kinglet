## 1. Contracts

- [ ] 1.1 Add `MailRule.onNewMail` and the message list form of `RuleScope`; verify with a test that rules and conversations stored before still decode

## 2. Server

- [ ] 2.1 Add the migration and the stored position; verify with store tests for switching triage on, a renumbered folder and a new account
- [ ] 2.2 Catch up in `MailAutomation` (startup, batches of 40, 7 days, 10 minute check); verify with tests for the closed, paused and no-agent cases and for mail read in the meantime
- [ ] 2.3 Let the triage turn pick a rule and store it with the label; verify with tests for an unknown rule, The Feed, a pending and a denied sender, a label without a rule and one turn under the `smart` policy
- [ ] 2.4 Start one run per picked rule on its messages, behind the usage guard, and skip the draft for that mail; verify with tests for two rules in one batch and a guard that pauses in between
- [ ] 2.5 Repeat a run that was cut off and continue the queue at startup; verify with tests for handled messages and for a run the user stopped
- [ ] 2.6 Leave out the "finished" notification for runs on new mail; verify with tests for a finished and a failed run

## 3. Web

- [ ] 3.1 Add the switch, the mark in the list and the new pause text; verify with component tests for triage on and off

## 4. Docs

- [ ] 4.1 Extend the "Rules" section of `README.md` with running on new mail and catching up; verify it matches the Automation block

## 5. Verification

- [ ] 5.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:it`; smoke test: quit Kinglet, send yourself one mail a rule applies to and one it does not, open Kinglet and check that exactly one run starts
