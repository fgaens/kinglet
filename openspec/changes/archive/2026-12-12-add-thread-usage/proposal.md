## Why

Users cannot see what an assistant conversation cost. Showing tokens and, where the agent
reports it, an estimated cost per conversation makes heavy threads visible.

## What Changes

- Every finished turn adds its tokens (input including cache reads and writes, and output) to
  the conversation's totals, plus the estimated cost when the agent reports one (Claude does,
  Codex on a ChatGPT plan does not).
- The conversation header and the conversation list show the totals, e.g. "18.4k tokens ·
  $0.06"; a tooltip splits input and output and counts turns.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `assistant-threads`: per-conversation token and cost totals.

## Impact

- Migration `0008_thread_usage` adds usage columns to `threads`.
- `TokenUsage` gains `costUsd` and `cumulative`; Claude reads `modelUsage` and
  `total_cost_usd`; `AssistantThread` gains `usage`.
- Web: totals in the thread header and list.
