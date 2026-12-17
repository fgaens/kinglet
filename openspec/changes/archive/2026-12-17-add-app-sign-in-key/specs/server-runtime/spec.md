## ADDED Requirements

### Requirement: Sign-in key
The server SHALL keep a random sign-in key in its data directory, create it on start when it is
missing or malformed, and print a sign-in link `http://<host>:<port>/sign-in?key=<key>` when it
starts. It SHALL answer a WebSocket upgrade at `/ws` with 401 unless the request carries the key in
the cookie `kinglet_key_<port>`. `GET /sign-in` with the key SHALL set that cookie (`HttpOnly`,
`SameSite=Strict`, `Path=/`) and redirect to `/`; without the key or with a wrong key it SHALL show
a page that explains where to find the link and set no cookie. `GET /api/session` SHALL answer 204
with the cookie and 401 without it. The OAuth callback and the MCP endpoint SHALL NOT require the
cookie.

#### Scenario: Socket without the key
- **WHEN** a program without the cookie opens `ws://127.0.0.1:4870/ws` without an `Origin`
- **THEN** the upgrade is answered with 401

#### Scenario: Sign in with the link
- **WHEN** a browser opens the link the server printed
- **THEN** it gets the cookie, lands on `/` and its WebSocket connects

#### Scenario: Wrong key
- **WHEN** a browser opens `/sign-in?key=guess`
- **THEN** it gets a 403 page and no cookie

#### Scenario: Restart
- **WHEN** the server restarts
- **THEN** it prints the same link and a signed-in browser reconnects without signing in again
