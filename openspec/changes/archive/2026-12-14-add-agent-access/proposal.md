## Why

Kinglet's mail tools are only reachable by a turn Kinglet started itself: the MCP endpoint accepts
a token that lives as long as that turn. The people Kinglet is built for already work in Claude
Code and Codex all day and want their mail there too ("what did Jane say about the offsite?",
"archive this week's receipts") without opening the mail client. Spark (a CLI with Read and Triage
permissions), Superhuman (Mail MCP) and Zero offer exactly this.

## What Changes

- Access tokens the user creates in Settings, each with a name and a level: `read` (search and
  read) or `triage` (also organise: flags, moves, senders, Reply Later). Only the hash is stored;
  the token is shown once.
- The MCP endpoint accepts these tokens next to the per-turn tokens. External agents never send
  or delete mail and cannot ask the user questions; a tool outside the token's level fails with a
  message that says why.
- A Settings section "Agent access": the endpoint URL, the tokens with when they were last used,
  create and revoke, and the ready-made setup command for Claude Code and Codex.

## Capabilities

### New Capabilities

- `agent-access`: access tokens for the user's own agents, their levels and their lifecycle.

### Modified Capabilities

- `mail-mcp`: authentication also accepts access tokens, and approval rules depend on the caller.
- `settings`: the overlay gets an Agent access section.

## Non-goals

- A `kinglet mcp` stdio command: both agents speak streamable HTTP, and the Mac app keeps its
  port between launches, so a bridge binary adds nothing yet.
- Sending or deleting mail from external agents, with or without approval.
- Approvals in Kinglet for external agents, an audit log of their calls, expiry dates.
- Access from other machines: the server keeps listening on the loopback interface only.

## Impact

- `packages/contracts`: `agentAccess.ts` (levels, token info, RPC payloads), three RPCs.
- `apps/server`: migration `0015_access_tokens`, `agents/AccessTokens.ts`, `AgentMcp.url`,
  `McpCaller` becomes a union, `McpAuth` checks both token kinds, tool handlers gate by caller.
- `apps/web`: `components/settings/AgentAccessSection.tsx`, section id `access`.
- `README.md`: how to connect Claude Code and Codex.
