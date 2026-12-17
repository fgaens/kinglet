## 1. Server

- [ ] 1.1 `app-key` in the secret store, created when missing or malformed
- [ ] 1.2 `/ws` requires the key cookie; `/sign-in` sets it; `/api/session` reports it
- [ ] 1.3 Print the sign-in link at start; update the warning for a non-loopback host
- [ ] 1.4 Tests for the socket, the link, the cookie, the probe and the stored key

## 2. Clients

- [ ] 2.1 Mac app reads the link from its server, hides it from its output and opens the window with it
- [ ] 2.2 `pnpm dev` prints the link with the Vite address; Vite proxies `/sign-in`
- [ ] 2.3 Web client opens `/sign-in` when `/api/session` answers 401 after a failed connection
- [ ] 2.4 Tests for reading the link in the Mac app and for the web client probe

## 3. Docs and verification

- [ ] 3.1 README: sign in with the printed link
- [ ] 3.2 Typecheck, lint, format, tests, integration tests, `openspec validate --strict`
