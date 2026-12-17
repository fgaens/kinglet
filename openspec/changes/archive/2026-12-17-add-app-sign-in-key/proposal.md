## Why

The server's mail and agent API at `/ws` accepts any program that can reach the port. The `Host` and
`Origin` checks stop web pages, not programs: another account on the same Mac, a device on the
network when `KINGLET_HOST` exposes the server, or an agent whose sandbox hides Kinglet's files but
allows local network calls can open the socket and read, send and delete mail, or create an access
token with more rights than the one it was given.

## What Changes

- The server keeps a random sign-in key in its data directory and creates it on first start.
- `/ws` accepts only requests that carry the key in a cookie; other upgrades get 401.
- `GET /sign-in?key=…` sets that cookie and redirects to the app. The server prints this link when
  it starts.
- `GET /api/session` answers 204 with a valid cookie and 401 without.
- The Mac app reads the link from its server and opens the window with it, so it signs in without
  showing the key.
- `pnpm dev` prints the link with the web dev server's address.
- The web client opens the sign-in page when it can't connect because it isn't signed in.

## Non-goals

- Stopping a program that runs as the user without a sandbox. It can read the key, the mail
  passwords and the database in the data directory itself.
- Accounts, passwords or HTTPS for the server.
- Guarding the OAuth callback, which the system browser opens, or the MCP endpoint, which has its
  own tokens.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `server-runtime`: the RPC socket requires the sign-in key.
- `desktop-app`: the window signs in with the server's key.
- `app-shell`: the client opens the sign-in page when it isn't signed in.
