## Context

`TurnInput.mcp` and the `AgentMcp` seam already exist (no-op). Mail services (`MailStore`,
`MailSync`, `MailActions`, `MailComposer`) hold all behaviour; tools are thin adapters.

## Decisions

### Effect `McpServer.layerHttp` + `Toolkit`

Tools are `Tool.make` definitions with `failureMode: "return"` and a single `ToolFailure`
schema, registered with `McpServer.toolkit`. Protocols `2025-06-18` and `2026-07-28` (what Claude
Code and Codex speak). The layer refuses `Origin` headers by default.

### Auth as MCP middleware providing `McpCaller`

`McpServer.middleware` reads `authorization: Bearer <token>`, hashes it, and looks it up in
`AgentMcp`'s in-memory map `sha256 → threadId`. It provides `McpCaller { threadId }` to handlers
and fails with JSON-RPC `-32001` otherwise. Tokens are issued in `runTurn` and revoked in its
finalizer, so a leaked token dies with the turn.

### Approvals in the tool, not the provider

Write tools call `AgentThreads.approve(threadId, request)`, which reuses the thread approval
flow and returns at once in full-access mode. Claude gets `allowedTools: ["mcp__nai__*"]` so it
does not prompt a second time. Codex gets `default_tools_approval_mode = "approve"` on the `nai`
server for the same reason; if a Codex build still elicits, it lands in the same approval card.

### Base URL

`AgentMcp` builds `http://<host>:<port>/mcp` from `ServerConfig`; tests pass the URL of their
test server.

## Risks / Trade-offs

- [Tools get stale data before first sync] → search reads the local cache, which is what the
  user sees as well.
