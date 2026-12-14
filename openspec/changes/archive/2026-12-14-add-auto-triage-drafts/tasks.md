## 1. Contracts

- [x] 1.1 `settings.ts`: `autoTriage` and `autoDraft` in `AssistantSettings` and the patch
- [x] 1.2 `usage.ts`: `automationPause(windows, now)`
- [x] 1.3 Tests: defaults and patch, pause at 90%, ahead of pace, unknown usage

## 2. Server

- [x] 2.1 `MailTriage.labelsFor`: look up stored labels under the lock
- [x] 2.2 `agents/MailAutomation.ts`: watermarks, eligible arrivals, usage guard, triage, Reply Later and draft; add to `agentLayer` and start it with the server
- [x] 2.3 Tests: off by default, labels new Imbox mail, skips Feed, read and older mail, drafts for `reply` only, needs triage, paused at 92%, unknown usage runs, one turn with the smart policy

## 3. Web

- [x] 3.1 Automation block in `AssistantSection` with the switches, note and paused or waiting line
- [x] 3.2 Tests: switch states, patches, paused and no-agent lines

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` pass
- [x] 4.2 `pnpm build` passes
