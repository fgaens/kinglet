## 1. Contracts

- [x] 1.1 `AgentProviderKind`, `RuntimeMode`, `ProviderStatus`, `AssistantThread`, `ThreadItem`, `AgentEvent`, `AgentError`
- [x] 1.2 RPCs `agents.providers`, `threads.*`, `agent.events`

## 2. Server

- [x] 2.1 Migration `0003_agents` and `AgentStore` (threads, items, restart recovery)
- [x] 2.2 `AgentProviderAdapter` interface and `RuntimeEvent` model
- [x] 2.3 `AgentThreads` (create, send, interrupt, approvals, delete, streaming overlay); tests with a fake provider
- [x] 2.4 Claude adapter (Agent SDK, per-turn `query` with `resume`, `canUseTool`); mapping and options tests; manual smoke with the installed CLI
- [x] 2.5 Codex adapter (`codex app-server` JSON-RPC, `thread/start|resume`, `turn/start`, approvals, interrupt); tests against a fake app-server; handshake checked with the installed CLI
- [x] 2.6 Provider discovery for both CLIs
- [x] 2.7 RPC handlers and layer wiring

## 3. Web

- [x] 3.1 Agent state atoms and event subscription
- [x] 3.2 Assistant panel: provider help, thread list, new thread with provider/mode/message context, thread view with streaming, tool calls, approval cards, stop
- [x] 3.3 Shell layout (fourth column on wide screens, replaces reader below `xl`, own pane on phones), reader button and `.` shortcut

## 4. Verification

- [x] 4.1 `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm test:it` pass; Claude question about a message answered in the running app
