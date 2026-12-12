## Why

Assistant threads can talk about one quoted email but cannot look anything up or act. T3 Code
gives its agents tools through its own MCP server; nai does the same for mail so Claude and Codex
can search, read, triage and send on the user's behalf, with the user approving every change.

## What Changes

- An MCP server at `/mcp` (Streamable HTTP, Effect `McpServer`) with mail tools: list accounts,
  list folders, search messages, read a message, mark read/unread/flagged, move (archive, trash,
  junk, inbox or a folder), delete, and send (new mail or reply).
- Per-turn bearer tokens: each agent turn gets a random token bound to its thread; only its
  SHA-256 hash is kept, and it stops working when the turn ends. Browser origins are refused.
- Read-only tools run without asking. Tools that change mail or send it ask the user through the
  thread's approval card in `approval-required` mode, regardless of provider.
- Both adapters register the server with the agent (Claude `mcpServers` + pre-allowed tools,
  Codex `mcp_servers.nai` thread config).
- Reading a message through a tool does not mark it read.

## Capabilities

### New Capabilities

- `mail-mcp`: the MCP server and its mail tools for agents.

### Modified Capabilities

None.

## Non-goals

- Exposing the MCP server to agents nai did not launch, OAuth for MCP clients, attachments,
  drafts stored on the server, bulk rules.

## Impact

- New route `/mcp`; `AgentMcp` gains a real implementation issuing tokens.
- `MailSync.getDetail` gains a `markSeen` option; `MailStore` gains message search.
