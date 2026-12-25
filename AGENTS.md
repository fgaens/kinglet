# Kinglet

An AI-native mail client: you bring your own mail accounts (Gmail, Outlook, iCloud, any IMAP server) and your own agent subscription (Claude Code, Codex).
A local server syncs mail into SQLite, drives the installed agent CLIs and exposes mail to them as MCP tools; web, Mac and linked-device clients talk to that server.

## Layout

| Path                 | What it holds                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server`        | `@kinglet/server`: Effect 4 server. SQLite, WebSocket RPC, mail (`src/mail`), agents and MCP (`src/agents`), OAuth, remote access (`src/remote`). Runs from source. |
| `apps/web`           | `@kinglet/web`: React 19 + Vite + Tailwind 4 client, also the Home Screen app for linked iPhone/iPad.                                                               |
| `apps/desktop`       | `@kinglet/desktop`: Electron macOS app that bundles server and web client.                                                                                          |
| `apps/host`          | `profile.ts`, `failures.ts`: profile lock and background-host helpers shared by server and desktop. Not a workspace package.                                        |
| `packages/contracts` | `@kinglet/contracts`: Effect Schema wire contracts and the RPC group shared by server and clients.                                                                  |
| `packages/markdown`  | `@kinglet/markdown`: Markdown to mail-safe HTML, shared by server and web.                                                                                          |
| `openspec/`          | `specs/<capability>/spec.md` (current behaviour), `changes/<name>/` (proposals), `changes/archive/`, `ideas/`, `config.yaml`.                                       |
| `design/ux-review`   | UX review with screenshots.                                                                                                                                         |
| `scripts/dev.ts`     | Starts server and web dev server together.                                                                                                                          |

## Commands

Node >= 24, pnpm 10 (`packageManager` in `package.json`). Run from the repo root.

| Task                                                            | Command                                     |
| --------------------------------------------------------------- | ------------------------------------------- |
| Install                                                         | `pnpm install`                              |
| Dev (server `:4870` + web `:5173`, data in `./.kinglet-dev`)    | `pnpm dev`                                  |
| Build all apps                                                  | `pnpm build`                                |
| Serve the built web app from the server                         | `pnpm start`                                |
| Typecheck (root + every package)                                | `pnpm typecheck`                            |
| Lint (oxlint), format / check (oxfmt)                           | `pnpm lint`, `pnpm fmt` / `pnpm fmt:check`  |
| Unit tests (vitest)                                             | `pnpm test`, one area: `pnpm test <filter>` |
| Integration tests (GreenMail, needs Docker)                     | `pnpm test:it`                              |
| Mac app from source / `.dmg` + `.zip` in `apps/desktop/release` | `pnpm desktop:dev` / `pnpm desktop:dist`    |

Per package: `pnpm --filter @kinglet/server dev|start`, `pnpm --filter @kinglet/web dev|build|preview|icons`, `pnpm --filter @kinglet/desktop build|start|dist|icon`, and `typecheck` in every package.

The server prints a sign-in link on start; open it once per browser. Do not run the apps against real mailboxes to verify a change; use the tests.

## Conventions

- TypeScript, ESM, relative imports with the `.ts` extension. `tsconfig.base.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noEmit`.
- No `any` (`typescript/no-explicit-any` is an error). Inferred types over annotations.
- No code comments unless they state a constraint the code cannot show. oxfmt `printWidth` 100; `openspec/**` is excluded from lint and format.
- Server code is Effect services: `Context.Service`, `Effect.fn("Service.op")`, `Layer`. Node builtins are imported as `Node*` namespaces.
- Tests: vitest with `@effect/vitest`, in `test/` next to `src/`, named `*.test.ts(x)`. Integration tests are `*.it.test.ts` and only run with `KINGLET_IT=1`.
- Dependency versions live in the `catalog:` of `pnpm-workspace.yaml`.
- Conventional commits: `type(scope): description`.

Module boundaries:

| Rule                                                                                                    | Where                                                                                        |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Wire types and RPC definitions only in `packages/contracts`; no heavy runtime logic there.              | `packages/contracts/src`                                                                     |
| Every RPC is classified `local`, `mail` or `assistant`; a new RPC must be added to `RPC_ACCESS`.        | `packages/contracts/src/rpcAccess.ts`                                                        |
| Provider complexity stays in adapters.                                                                  | `apps/server/src/mail/imap`, `apps/server/src/agents/claude`, `apps/server/src/agents/codex` |
| Agents reach mail only through the MCP tools.                                                           | `apps/server/src/agents/mcp/MailTools.ts`                                                    |
| Orchestration stays pure, the UI stays dumb: state in `apps/web/src/state`, logic in `lib` and `hooks`. | `apps/web/src`                                                                               |

## OpenSpec workflow

1. Behaviour is specified in `openspec/specs/<capability>/spec.md` (requirements with scenarios).
2. A change starts as `openspec/changes/<name>/` with `proposal.md` (one feature increment, with Non-goals), `design.md`, `tasks.md` (grouped per package, ending with a verification task) and spec deltas under `specs/`.
3. Implement the tasks, then sync the deltas into `openspec/specs` and move the change to `openspec/changes/archive/<date>-<name>`.
4. Skills for each step are in `.claude/skills/openspec-*` and `.claude/commands/opsx`. A pull request names its change (`.github/pull_request_template.md`).

## How to verify a change

All must pass; CI (`.github/workflows/ci.yml`) runs the same, tests on Node 24 and 26.

```sh
pnpm fmt:check
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm test:it      # when mail or provider code changed
```

When the UI changed, also try it in the running app.

The list is the gate before a push, not a loop to run after every edit:

- While working, run only the tests of what you changed: `pnpm test <file or area>`.
- Run the full list once, when the change is done. Do not repeat a check that passed on the same code.
- Do not run a test in a loop to look for a flake unless the flake is the task.
- Wait for a background command to report; do not poll it with `sleep`.

## More

- [docs/PRODUCT.md](docs/PRODUCT.md): who it is for and the capability map.
- [docs/DESIGN.md](docs/DESIGN.md): architecture, data flows, where state lives.
- [docs/SECURITY.md](docs/SECURITY.md): threat model, mitigations with code references, gaps.
