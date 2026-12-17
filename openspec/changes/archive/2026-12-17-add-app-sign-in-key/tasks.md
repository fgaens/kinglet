## 1. Server

- [x] 1.1 `app-key` in the secret store, created when missing or malformed
- [x] 1.2 `/ws` requires the key as a handshake subprotocol; `/api/session` checks a bearer key
- [x] 1.3 Print the sign-in link at start; update the warning for a non-loopback host
- [x] 1.4 Tests for the socket, the link, the probe and the stored key

## 2. Clients

- [x] 2.1 Mac app reads the link from its server, hides it from its output and opens the window with it
- [x] 2.2 `pnpm dev` prints the link with the Vite address; Vite has `strictPort` and denies `.kinglet-dev`
- [x] 2.3 Web client keeps the key from the link, offers it on connect and shows a sign-in screen when signed out
- [x] 2.4 Tests for reading the link in the Mac app and for the web client's key and probe

## 3. Docs and verification

- [x] 3.1 README: sign in with the printed link
- [x] 3.2 Typecheck, lint, format, tests, integration tests, `openspec validate --strict`; ran the server and the bundled Mac-app server against a scratch data directory
