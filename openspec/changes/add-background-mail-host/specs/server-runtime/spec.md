## ADDED Requirements

### Requirement: Exclusive profile ownership

Every Kinglet server SHALL acquire exclusive ownership of the resolved data directory before
opening the mail database, applying migrations, creating secrets, serving requests or starting
workers. It SHALL hold ownership through shutdown. During an explicit mode switch the managed
host MAY wait for the previous owner to release the profile for a bounded time. Unresolved
contention SHALL fail with a distinct profile-in-use error. Process death SHALL release
ownership without manual file deletion.

#### Scenario: Concurrent starts on different ports
- **WHEN** two servers start against the same directory on different ports at the same time
- **THEN** only one proceeds and the other reports the conflict without migrating or syncing

#### Scenario: Transfer in progress
- **WHEN** a managed host starts as the app-owned process is shutting down
- **THEN** it waits without starting workers and only begins startup once it owns the profile

#### Scenario: Directory alias
- **WHEN** a standalone server starts through a symlink to a running host's data directory
- **THEN** it reports that the profile is in use

#### Scenario: Independent development profile
- **WHEN** another server starts on a free port with its own data directory
- **THEN** both servers run independently

#### Scenario: Crash
- **WHEN** a process dies without a clean shutdown
- **THEN** a subsequent server can claim the same profile and perform normal recovery

## MODIFIED Requirements

### Requirement: Sign-in key
The server SHALL keep a random sign-in key in its data directory and create it on start when
missing or malformed. At startup it SHALL print a link `http://<host>:<port>/sign-in#key=<key>`
in standalone and app-owned modes. A managed background host SHALL instead make the link
available privately to the owning user's desktop only while ready. It SHALL NOT print the key
or link to service output or include either in discovery records. The key SHALL follow `#` so
it never reaches a server or a `Referer` in the URL. The server SHALL answer a WebSocket upgrade
at `/ws` with 401 unless the handshake offers the subprotocol `kinglet-key.<key>`, and SHALL NOT
accept the key from a cookie. `GET /api/session` SHALL answer 204 for the key in
`Authorization: Bearer <key>` and 401 otherwise. The OAuth callback and the MCP endpoint SHALL
NOT require the key.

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
- **WHEN** a standalone server restarts at the same address with its key intact
- **THEN** it prints the same link and a signed-in browser reconnects without signing in again

#### Scenario: Managed startup
- **WHEN** the host starts at login
- **THEN** its output contains no sign-in link or key, the local desktop can sign in privately
  and an unrelated local user cannot retrieve the link through host discovery
