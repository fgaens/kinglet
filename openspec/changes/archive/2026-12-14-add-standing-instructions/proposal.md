## Why

Every agent turn in Kinglet starts from the same built-in prompt, so the user has to repeat their
preferences ("answer `.be` senders in Dutch", "never draft for recruiters") in each conversation,
and triage and reply drafts cannot follow them at all. Shortwave (AI Memories), Superhuman
(Personalization) and Cora all let the user state such preferences once.

## What Changes

- A setting `assistant.instructions`: free text of at most 4000 characters, empty by default.
- The server adds the instructions to the system prompt of every agent turn: assistant
  conversations, triage, reply drafts and sender suggestions. Empty instructions leave the prompt
  as it is. A change applies from the next turn on.
- A Settings section "Assistant" with a text field for the instructions, a character count and a
  Save button.

## Capabilities

### New Capabilities

- `assistant-instructions`: how the user's standing instructions reach agent turns.

### Modified Capabilities

- `server-settings`: the settings hold `assistant.instructions`.
- `settings`: the overlay gets an Assistant section.

## Non-goals

- Instructions per account, per sender or per feature.
- Memories the assistant writes itself ("remember that…").
- A writing-style profile learned from sent mail (next change).

## Impact

- `packages/contracts`: `AssistantSettings`, `ASSISTANT_INSTRUCTIONS_MAX`, patch and merge.
- `apps/server`: `withInstructions` in `agents/prompts.ts`, used by `OneShotTurns` and
  `AgentThreads`; `OneShotTurns` now needs `ServerSettingsStore`.
- `apps/web`: `components/settings/AssistantSection.tsx`, section id `assistant`.
