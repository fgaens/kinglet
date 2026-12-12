## 1. Workspace

- [x] 1.1 Root `package.json`, `pnpm-workspace.yaml` (catalog), `tsconfig.base.json`, `.gitignore`, oxlint/oxfmt config; verify `pnpm install` succeeds
- [x] 1.2 Root scripts `dev`, `build`, `start`, `test`, `typecheck`, `lint`, `fmt`; verify each runs

## 2. Contracts

- [x] 2.1 `packages/contracts` with base schemas and `NaiRpcs` group containing `server.getInfo`; verify `tsc --noEmit` passes

## 3. Server

- [x] 3.1 `ServerConfig` service resolving `NAI_HOME`, port and host; unit test for default and override
- [x] 3.2 SQLite layer with WAL and migrator; test that a second start runs no migrations
- [x] 3.3 HTTP server: `/ws` RPC endpoint with origin check, static web assets with SPA fallback; test origin rejection and SPA fallback
- [x] 3.4 `server.getInfo` handler; test through an in-memory RPC client

## 4. Web

- [x] 4.1 Vite + React 19 + Tailwind 4 app with `/ws` dev proxy; verify `vite build` succeeds
- [x] 4.2 RPC client atom with reconnect and a connection indicator
- [x] 4.3 Three-pane responsive layout with light/dark palette

## 5. Verification

- [x] 5.1 `pnpm typecheck`, `pnpm test`, `pnpm lint` pass; `pnpm build && pnpm start` serves the app and the indicator shows connected; restart of the server reconnects
