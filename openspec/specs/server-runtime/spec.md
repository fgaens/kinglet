# server-runtime Specification

## Purpose
Defines how the nai server process starts, where it stores durable state, and how clients reach it
over HTTP and WebSocket RPC.

## Requirements

### Requirement: Data directory
The server SHALL keep all durable state under one data directory: `$NAI_HOME` when set, otherwise
`~/.nai`. It SHALL create the directory on startup when it is missing, with permissions readable
only by the current user.

#### Scenario: Default location
- **WHEN** the server starts without `NAI_HOME`
- **THEN** it uses `~/.nai` and creates `~/.nai/userdata/nai.sqlite`

#### Scenario: Override
- **WHEN** the server starts with `NAI_HOME=/tmp/nai-dev`
- **THEN** it stores its database under `/tmp/nai-dev/userdata/` and does not touch `~/.nai`

### Requirement: Database migrations
The server SHALL apply pending database migrations before it accepts connections, in order and at
most once each.

#### Scenario: Fresh start
- **WHEN** the server starts against an empty data directory
- **THEN** all migrations run and a second start runs none

### Requirement: Local-only listener
The server SHALL listen on `127.0.0.1` by default on port `$NAI_PORT` (default `4870`), and SHALL
reject WebSocket upgrades whose `Origin` is neither absent nor same-host.

#### Scenario: Foreign origin
- **WHEN** a page served from `https://evil.example` opens `ws://127.0.0.1:4870/ws`
- **THEN** the upgrade is refused

### Requirement: Web app and RPC endpoint
The server SHALL serve the built web client at `/` (falling back to `index.html` for client
routes) and the typed RPC protocol over WebSocket at `/ws`.

#### Scenario: Server info
- **WHEN** a client calls `server.getInfo`
- **THEN** it receives the server version, the data directory and the server start time

#### Scenario: Client route
- **WHEN** a browser requests `/inbox/some-id`
- **THEN** the server responds with the web client's `index.html`
