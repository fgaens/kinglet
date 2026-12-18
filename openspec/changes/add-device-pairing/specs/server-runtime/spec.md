## MODIFIED Requirements

### Requirement: Local-only listener
The server's administrative listener SHALL listen on `127.0.0.1` by default on port
`$KINGLET_PORT` (default `4870`), and SHALL reject WebSocket upgrades whose `Origin` is neither
absent nor same-host. Every request SHALL name the server by a loopback name (`localhost`,
`127.0.0.1`, `[::1]`) or by the address it was configured to listen on in its `Host` header; any
other host SHALL be answered with 403, so a foreign domain that resolves to the loopback address
cannot reach the server, and a private HTTPS route forwarded to this port by mistake cannot use
it. The administrative listener SHALL NOT accept a device session. Remote access SHALL use its
own listener and SHALL NOT change this one.

#### Scenario: Foreign origin
- **WHEN** a page served from `https://evil.example` opens `ws://127.0.0.1:4870/ws`
- **THEN** the upgrade is refused

#### Scenario: Foreign host name
- **WHEN** a request arrives with `Host: evil.example:4870`
- **THEN** it is answered with 403, whatever its path or `Origin`

#### Scenario: Route forwarded to the wrong port
- **WHEN** a private route forwards `https://home-mac.tailnet-example.ts.net` to port 4870 and a
  request arrives with that host name
- **THEN** it is answered with 403

#### Scenario: Remote access turned on
- **WHEN** remote access is turned on
- **THEN** port 4870 keeps the same host, origin and sign-in rules and the remote listener uses
  another port

### Requirement: Sign-in key
The server SHALL keep a random sign-in key in its data directory and create it on start when
missing or malformed. It SHALL record the profile instance the key was created under, and SHALL
replace the key before serving requests when that instance is not the current one, because the
profile was copied to another machine. At startup it SHALL print a link
`http://<host>:<port>/sign-in#key=<key>` in standalone and app-owned modes. A managed background
host SHALL instead make the link available privately to the owning user's desktop only while
ready. It SHALL NOT print the key or link to service output or include either in discovery
records. The key SHALL follow `#` so it never reaches a server or a `Referer` in the URL. The
server SHALL answer a WebSocket upgrade at `/ws` with 401 unless the handshake offers the
subprotocol `kinglet-key.<key>`, and SHALL NOT accept the key from a cookie. `GET /api/session`
SHALL answer 204 for the key in `Authorization: Bearer <key>` and 401 otherwise. The OAuth
callback and the MCP endpoint SHALL NOT require the key. The remote listener SHALL NOT accept the
key.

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

#### Scenario: Copied profile
- **WHEN** a copied profile starts on another machine and a browser offers the key from the
  original
- **THEN** the upgrade is answered with 401 and the copy prints a new link
