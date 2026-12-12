## 1. Contracts

- [x] 1.1 `UsageWindow`, `ProviderUsage`, `UsageChanged` event, `usage.get` / `usage.refresh` RPCs
- [x] 1.2 Helpers: merge windows by id, meter tone, reset formatting (tests)

## 2. Server

- [x] 2.1 Claude probe and `rate_limit_event` mapping
- [x] 2.2 Codex probe and `account/rateLimits/updated` mapping
- [x] 2.3 `AgentUsage` service: refresh schedule, keep last good windows, merge live updates
- [x] 2.4 Tests with fake adapters and the fake Codex app-server

## 3. Web

- [x] 3.1 Usage atoms, overview section with refresh, compact meter in the thread list header

## 4. Verification

- [x] 4.1 `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm test:it`; real Claude probe shows windows in the running app
