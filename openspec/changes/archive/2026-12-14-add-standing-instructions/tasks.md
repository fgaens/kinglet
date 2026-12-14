## 1. Contracts

- [x] 1.1 `settings.ts`: `ASSISTANT_INSTRUCTIONS_MAX`, `AssistantSettings` with `instructions` (default empty, max 4000), `assistant` in `ServerSettings`, `ServerSettingsPatch` and `applySettingsPatch`
- [x] 1.2 Tests: default, patch keeps other settings, over-long text fails to decode

## 2. Server

- [x] 2.1 `agents/prompts.ts`: `withInstructions(prompt, instructions)`, unchanged prompt for empty or whitespace text
- [x] 2.2 `OneShotTurns.run` reads the settings and wraps the system prompt (triage, reply drafts, sender suggestions)
- [x] 2.3 `AgentThreads` wraps `systemPrompt` when a turn starts
- [x] 2.4 Tests: `withInstructions`, settings file round trip and too-long patch through the RPC, triage and conversation turns carry the instructions, a change applies to the next turn

## 3. Web

- [x] 3.1 `settingsRoute.ts`: section `assistant` before `about`
- [x] 3.2 `components/settings/AssistantSection.tsx`: text field, note, count, Save, saved and error states
- [x] 3.3 Register the section in `SettingsOverlay`
- [x] 3.4 Tests: hash, form states (dirty, count, saved, error)

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` pass
- [x] 4.2 `pnpm build`, start the server against a temporary `KINGLET_HOME` and check it serves the Assistant section
