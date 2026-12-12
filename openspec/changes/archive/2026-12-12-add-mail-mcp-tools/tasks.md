## 1. Server

- [x] 1.1 `MailStore.searchMessages`; `MailSync.getDetail` with `markSeen`
- [x] 1.2 `AgentMcp` token issue/verify/revoke and endpoint URL; wire into `AgentThreads.runTurn`
- [x] 1.3 `AgentThreads.approve` for tool approvals
- [x] 1.4 Mail toolkit and handlers; auth middleware; `/mcp` route
- [x] 1.5 Claude `allowedTools` for `mcp__nai__*`
- [x] 1.6 Tests: MCP client against the test server (auth, search/read, approval approve/decline, full access)

## 2. Verification

- [x] 2.1 `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm test:it` pass; a Claude turn archives a demo message after approval in the running app
