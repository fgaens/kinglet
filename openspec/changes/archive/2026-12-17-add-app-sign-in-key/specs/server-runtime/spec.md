## ADDED Requirements

### Requirement: Sign-in key
The server SHALL keep a random sign-in key in its data directory, create it on start when it is
missing or malformed, and print a sign-in link `http://<host>:<port>/sign-in#key=<key>` when it
starts; the key SHALL follow `#` so it never reaches a server or a `Referer`. It SHALL answer a
WebSocket upgrade at `/ws` with 401 unless the handshake offers the subprotocol
`kinglet-key.<key>`, and SHALL NOT accept the key from a cookie. `GET /api/session` SHALL answer 204
for the key in `Authorization: Bearer <key>` and 401 otherwise. The OAuth callback and the MCP
endpoint SHALL NOT require the key.

#### Scenario: Socket without the key
- **WHEN** a program opens `ws://127.0.0.1:4870/ws` without an `Origin` and without the key
- **THEN** the upgrade is answered with 401

#### Scenario: Sign in with the link
- **WHEN** a browser opens the link the server printed
- **THEN** the client keeps the key for that address, the address bar shows `/` and the socket
  connects

#### Scenario: Wrong key
- **WHEN** a handshake offers `kinglet-key.guess`
- **THEN** the upgrade is answered with 401

#### Scenario: Other local server
- **WHEN** a browser signed in at `http://127.0.0.1:4870` opens a page on `http://127.0.0.1:3000`
- **THEN** that request carries nothing that grants access to Kinglet

#### Scenario: Restart
- **WHEN** the server restarts
- **THEN** it prints the same link and a signed-in browser reconnects without signing in again
