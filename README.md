<img src="assets/icon.svg" width="64" height="64" alt="">

# Kinglet

An AI-native mail client. Bring your own agent subscription (Claude Code, Codex) and your own mail
accounts (Gmail, Outlook, iCloud, any IMAP server).

## Develop

```sh
pnpm install
pnpm dev          # server on :4870 + web on :5173 (data in ./.kinglet-dev)
pnpm test
pnpm typecheck
pnpm lint
pnpm test:it      # integration tests against GreenMail (needs Docker)
```

`pnpm build && pnpm start` serves the built web app from the server at http://127.0.0.1:4870.

| Path                 | What                                                            |
| -------------------- | --------------------------------------------------------------- |
| `apps/server`        | Effect 4 server: SQLite, WebSocket RPC, mail and agent adapters |
| `apps/web`           | React 19 + Vite + Tailwind 4 client                             |
| `packages/contracts` | Schema + RPC contracts shared by server and clients             |
| `packages/markdown`  | Markdown to mail-safe HTML, shared by server and web            |
| `openspec/`          | Specs and change proposals                                      |

## License

[MIT](LICENSE)
