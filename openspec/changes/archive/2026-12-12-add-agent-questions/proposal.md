## Why

When the assistant needs the user to choose (which account, which draft tone, which of three
meetings), it can only ask in prose and stop the turn. The user then types an answer and the
agent starts over. A structured question with options keeps the turn going and makes answering a
single click.

## What Changes

- A new `ask_user` tool on nai's MCP server lets Claude and Codex ask one to four questions,
  each with two to four options, single or multiple choice.
- The conversation waits for an answer (new status "awaiting answer") and shows a question card:
  option buttons, an "Other" free-text answer, Submit and Skip.
- The answer returns to the agent as the tool result, and the turn continues; Skip tells the
  agent the user did not answer.
- Notifications announce a waiting question.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `assistant-threads`: question items, the awaiting-answer status and answering.
- `mail-mcp`: the `ask_user` tool.

## Impact

- Contracts: `ThreadStatus.awaitingAnswer`, `ThreadItem.Question`, `AgentQuestion`, RPC
  `threads.answer`, attention reason `question`.
- Server: `AgentThreads.ask` and `answer`; `ask_user` tool; recovery and notifications.
- Web: question card in the assistant panel; status labels.
