## 1. Contracts

- [x] 1.1 `settings.ts`: `ASSISTANT_WRITING_STYLE_MAX`, `writingStyle` in `AssistantSettings` and the patch
- [x] 1.2 `writingStyle.ts`: `WritingStyleInput`, `WritingStyleResult`, `WritingStyleError`; `writingStyle.learn` in `rpc.ts`
- [x] 1.3 Tests: default, patch keeps the instructions, over-long style fails to decode

## 2. Server

- [x] 2.1 `agents/writingStylePrompt.ts`: `ownText`, sample selection, system prompt, prompt, `cleanStyle`
- [x] 2.2 `agents/WritingStyle.ts`: fetch samples from the sent folders on the mail server, one-shot turn, errors; add to `agentLayer` and the RPC handlers
- [x] 2.3 `agents/prompts.ts`: `withWritingStyle`; use it in `ReplyDrafts` and `AgentThreads` before the instructions
- [x] 2.4 Tests: `ownText`, `cleanStyle`, learn (samples, quoted text left out, no samples, unavailable, empty answer, nothing stored or marked read), style in draft and conversation prompts and not in triage

## 3. Web

- [x] 3.1 `TextSettingForm` shared by the instructions and the writing style, with an optional generate action
- [x] 3.2 Writing-style field in `AssistantSection` with "Learn from sent mail"
- [x] 3.3 Tests: learn fills the field unsaved, no agent, failure keeps the text, save

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` pass
- [x] 4.2 `pnpm build` passes
