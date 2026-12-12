## Why

nai starts from an empty repository. Every later feature (mail accounts, agents, MCP tools, usage
limits) needs the same foundation T3 Code uses: one server process that owns state and talks to
clients over a typed WebSocket RPC, and a web UI that can also run inside a desktop shell.

## What Changes

- pnpm workspace with `apps/server`, `apps/web` and `packages/contracts`, shared TypeScript config,
  vitest and oxlint/oxfmt.
- Server: Effect 4 application with a data directory (`~/.nai` by default, `NAI_HOME` override),
  SQLite database with migrations, HTTP server that serves the built web app and an authenticated
  WebSocket RPC endpoint.
- Contracts: the RPC group with a first `server.getInfo` method.
- Web: React 19 + Vite + Tailwind 4 shell with the three-pane mail layout (sidebar, message list,
  reader) and a live connection indicator; dev mode proxies `/ws` to the server.
- Root scripts `dev`, `build`, `start`, `test`, `typecheck`, `lint`, `fmt`.

## Capabilities

### New Capabilities

- `server-runtime`: how the nai server starts, where it keeps state, and how clients connect to it.
- `app-shell`: the web client's frame - layout and connection state.

### Modified Capabilities

None.

## Non-goals

- Mail accounts, agents, MCP tools, usage limits (later changes).
- Electron desktop packaging, mobile clients, remote/tunnel access.

## Impact

- New dependencies: effect 4.2.x, @effect/platform-node, @effect/sql-sqlite-node, react 19,
  vite, tailwindcss 4, @base-ui/react, vitest.
- Creates the repository layout every later change builds on.
