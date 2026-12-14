## 1. Contracts

- [x] 1.1 `agentAccess.ts`: `AccessLevel`, `AccessTokenId`, `AccessTokenInfo`, create input and result, `AgentAccessError`, limits
- [x] 1.2 RPCs `agentAccess.list`, `agentAccess.create`, `agentAccess.revoke`

## 2. Server

- [x] 2.1 Migration `0015_access_tokens`
- [x] 2.2 `AccessTokens` service: list, create, revoke, verify with throttled last use
- [x] 2.3 `AgentMcp.url`; RPC handlers
- [x] 2.4 `McpCaller` union; `McpAuth` accepts access tokens
- [x] 2.5 Tool handlers gate by caller: read, triage, never (Trash, delete, send, ask)

## 3. Web

- [x] 3.1 Settings section `access` with URL, token list, revoke
- [x] 3.2 Create form, token shown once with the Claude Code and Codex commands

## 4. Docs and tests

- [x] 4.1 Server tests: lifecycle, levels over MCP, revoke, last use
- [x] 4.2 Web tests for the section
- [x] 4.3 README: connecting Claude Code and Codex
