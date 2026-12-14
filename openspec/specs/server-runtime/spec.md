# server-runtime Specification

## Purpose
Defines how the Kinglet server process starts, where it stores durable state, and how clients reach it
over HTTP and WebSocket RPC.

## Requirements

### Requirement: Data directory
The server SHALL keep all durable state under one data directory: `$KINGLET_HOME` when set, otherwise
`~/.kinglet`. It SHALL create the directory on startup when it is missing, with permissions readable
only by the current user.

#### Scenario: Default location
- **WHEN** the server starts without `KINGLET_HOME`
- **THEN** it uses `~/.kinglet` and creates `~/.kinglet/userdata/kinglet.sqlite`

#### Scenario: Override
- **WHEN** the server starts with `KINGLET_HOME=/tmp/kinglet-dev`
- **THEN** it stores its database under `/tmp/kinglet-dev/userdata/` and does not touch `~/.kinglet`

### Requirement: Database migrations
The server SHALL apply pending database migrations before it accepts connections, in order and at
most once each.

#### Scenario: Fresh start
- **WHEN** the server starts against an empty data directory
- **THEN** all migrations run and a second start runs none

### Requirement: Local-only listener
The server SHALL listen on `127.0.0.1` by default on port `$KINGLET_PORT` (default `4870`), and SHALL
reject WebSocket upgrades whose `Origin` is neither absent nor same-host. Every request SHALL name
the server by a loopback name (`localhost`, `127.0.0.1`, `[::1]`) or by the address it was
configured to listen on in its `Host` header; any other host SHALL be answered with 403, so a
foreign domain that resolves to the loopback address cannot reach the server.

#### Scenario: Foreign origin
- **WHEN** a page served from `https://evil.example` opens `ws://127.0.0.1:4870/ws`
- **THEN** the upgrade is refused

#### Scenario: Foreign host name
- **WHEN** a request arrives with `Host: evil.example:4870`
- **THEN** it is answered with 403, whatever its path or `Origin`

### Requirement: Web app and RPC endpoint
The server SHALL serve the built web client at `/` (falling back to `index.html` for client
routes) and the typed RPC protocol over WebSocket at `/ws`.

#### Scenario: Server info
- **WHEN** a client calls `server.getInfo`
- **THEN** it receives the server version, the data directory and the server start time

#### Scenario: Client route
- **WHEN** a browser requests `/inbox/some-id`
- **THEN** the server responds with the web client's `index.html`
