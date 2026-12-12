## Why

nai's point is to let the user's own coding agents (Claude Code, Codex) work on their mail, the
way T3 Code lets them work on code. Before agents can get mail tools (next change) the server needs
to drive the installed agent CLIs, stream their output, and route their approval requests to the
user.

## What Changes

- Detect the installed `claude` and `codex` CLIs and whether they are signed in; show the result.
- Agent provider adapters behind one interface: Claude via the Claude Agent SDK, Codex via
  `codex app-server` (JSON-RPC over stdio). Both normalised into one runtime event stream: text
  deltas, tool calls, approval requests, turn completion, errors.
- Assistant threads: start a thread on a provider (optionally about a message), send follow-ups,
  stream replies, interrupt, approve or decline tool use, delete. Threads and their items are
  persisted and resumed with the provider's own session id after a restart.
- Runtime modes as in T3 Code, reduced to `approval-required` (default) and `full-access`.
- Agents run in an empty workspace directory under the nai home with no file or shell tools
  enabled; mail access arrives with the MCP change.
- Web: assistant panel next to the reader with thread list, chat, provider and mode pickers,
  approval cards, and "Ask assistant" on an open message.

## Capabilities

### New Capabilities

- `agent-providers`: discovering agent CLIs and running sessions on them.
- `assistant-threads`: persistent conversations with an agent, shown in the client.

### Modified Capabilities

None.

## Non-goals

- Mail tools for agents (MCP server) and the usage-limit overview: separate changes.
- Model catalogues, effort settings, attachments, editing or forking earlier turns, sub-agents.
- Installing or signing in to the CLIs from nai; nai only reports what is missing.

## Impact

- New server dependency: `@anthropic-ai/claude-agent-sdk`; Codex needs the `codex` binary on
  `PATH` (or `NAI_CODEX_PATH`).
- New tables `threads`, `thread_items`; new RPCs under `agents.*` and `threads.*`, and an
  `agent.events` stream.
