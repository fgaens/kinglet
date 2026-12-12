## Context

Empty repository. The stack follows T3 Code (see `openspec/config.yaml`), scaled down to one web
client and one server. Node 26 runs TypeScript directly (type stripping), so the server needs no
build step in development.

## Goals / Non-Goals

**Goals:**
- A layout every later change can extend without moving files.
- One typed wire contract (`packages/contracts`) imported by server and web.

**Non-Goals:**
- Remote access, pairing, multi-environment support.
- Production bundling of the server (the desktop change will decide on it).

## Decisions

### Workspace layout

```
apps/server      Effect services, RPC handlers, SQLite        node src/bin.ts
apps/web         React UI                                     vite
packages/contracts  Schema + RpcGroup (no runtime deps beyond effect)
```

### Tooling: plain Vite, Vitest, Oxlint, Oxfmt instead of `vite-plus`

T3 Code wraps these in `vite-plus` (`vp`). Using the underlying tools directly keeps the same
engines with fewer moving parts and better-known CLIs. Revisit if `vp` adds something we need.
TypeScript 7 (`tsc --noEmit`) for type checks; Node's type stripping to run `.ts` sources, which
rules out enums and parameter properties (enforced with `erasableSyntaxOnly`).

### Transport: effect/rpc over WebSocket with JSON serialization

Same as T3 Code (`RpcServer.makeProtocolWithHttpEffectWebsocket` + `RpcSerialization.layerJson`).
The client uses `RpcClient.layerProtocolSocket` with a browser WebSocket and retries the socket
with exponential backoff. Streams (`stream: true` RPCs) carry live updates in later changes, so no
second channel is needed.

### Persistence: SQLite via effect/sql

`@effect/sql-sqlite-node` with `SqliteMigrator.fromRecord`, migrations kept in
`apps/server/src/persistence/migrations/`. WAL mode. One file per data directory.

### Web state: effect atoms

`@effect/atom-react` gives an `AtomRpc` client whose queries/mutations are atoms, matching T3
Code's client runtime without a separate query library.

### UI kit

Tailwind 4 with CSS variables for the palette, Base UI (`@base-ui/react`) for interactive
primitives, `lucide-react` icons. Components own their look in `apps/web/src/components/ui`.

### Origin check

The server binds to loopback and checks `Origin` on upgrade. That blocks drive-by pages from
talking to a local mail server. Token auth arrives with remote access, if ever.

## Risks / Trade-offs

- [Effect 4 APIs are young and differ from Effect 3] → keep Effect usage to documented modules
  (`effect/rpc`, `effect/sql`, `effect/http`) and check `node_modules/effect` typings.
- [Node type stripping forbids some TS syntax] → `erasableSyntaxOnly` makes `tsc` flag it.
