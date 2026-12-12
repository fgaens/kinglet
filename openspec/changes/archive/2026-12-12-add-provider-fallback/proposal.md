## Why

When Claude hits its session limit or fails mid-conversation, the thread is stuck: the user has
to start over with Codex and re-explain. Switching the same thread to the other agent and
retrying keeps the conversation going.

## What Changes

- A failed turn offers "Retry" and, when the other agent is available, "Retry with Codex" (or
  Claude). Retrying re-runs the last user message without adding it again.
- Switching provider clears the provider session. A turn without a provider session in a
  thread that already has messages gets the earlier conversation (user and assistant messages,
  the newest 20,000 characters) and the email context in its prompt, so the new agent knows
  what was said.
- A notice in the thread records the switch ("Continued with Codex").

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `assistant-threads`: retry and provider switching.

## Impact

- RPC `threads.retry`; `AgentStore.setProvider`; `conversationHistory` prompt helper.
- Web: retry buttons on failed threads.
