## Context

Mirrors T3 Code's provider adapters (Claude Agent SDK, `codex app-server`) at a smaller scale:
no model catalogue, no checkpoints, one turn at a time per thread. The next change adds an MCP
server; `TurnInput.mcp` is the seam it plugs into.

## Goals / Non-Goals

**Goals:** one provider-neutral event model; approvals routed to the UI; threads survive restarts.

**Non-Goals:** long-lived agent processes, parallel turns in a thread, token-level cost accounting.

## Decisions

### One process per turn, resumed by provider session id

Each turn starts a fresh `query()` (Claude, with `resume`) or a fresh `codex app-server`
(`thread/resume`). T3 Code keeps sessions alive with a streaming prompt queue; for an email
assistant the per-turn start-up (~1-4 s) is acceptable and removes idle-process management and
crash recovery. Interrupting is interrupting the fiber: stream finalizers call `query.interrupt()`
or `turn/interrupt` and stop the process.

### Provider-neutral `RuntimeEvent`

Adapters emit `SessionStarted | TextDelta | MessageCompleted | ToolStarted | ToolCompleted |
TurnCompleted | Error`; `AgentThreads` alone turns them into persisted `ThreadItem`s and
`AgentEvent`s. Event mapping is pure (`claudeEvents`, `codexNotification`) and unit-tested; the
Codex JSON-RPC client is tested against a scripted fake `app-server` peer.

### Approvals as Deferreds

`TurnInput.requestApproval` creates a pending `Approval` item and waits on a `Deferred` the
`threads.respond` RPC completes. Claude's `canUseTool` and Codex's `requestApproval` /
`mcpServer/elicitation/request` server requests both call it. Pending approvals at restart are
recorded as declined.

### Streaming to clients

Deltas go out as `TextDelta` events; the server also keeps the in-flight text and overlays it in
`threads.get`. The web client refetches the thread at most every 120 ms while deltas arrive,
which keeps the client stateless about partial text.

### Discovery without model turns

`claude --version` + `claude auth status --json` (`loggedIn`), `codex --version` +
`codex login status` (exit code). Cached 30 s. `NAI_CLAUDE_PATH` / `NAI_CODEX_PATH` override the
`PATH` lookup.

## Risks / Trade-offs

- [Codex shell tool cannot be removed] → read-only sandbox plus `untrusted` approval policy in
  approval-required mode.
- [Claude `bypassPermissions` in full-access mode] → harmless while no built-in tools are
  enabled; mail tools in the next change are scoped by the MCP server, not by this flag.
