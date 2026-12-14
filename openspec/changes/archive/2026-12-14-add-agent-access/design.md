## Context

`McpRoute` serves the mail toolkit over streamable HTTP at `/mcp`. `McpAuth` resolves a bearer
token to a thread through `AgentMcp.verify`, and every tool that changes mail calls
`approved(request)`, which shows an approval in that thread. The server listens on `127.0.0.1`
only and refuses requests with a browser `Origin`. The Mac app remembers its port and reuses it
while it is free.

## Goals / Non-Goals

**Goals:** the user's own Claude Code or Codex can read and organise mail through the endpoint
that already exists, with a permission the user chose up front.

**Non-Goals:** a second transport, remote access, anything irreversible from outside the app.

## Decisions

### Tokens over HTTP, no stdio bridge

Both CLIs add a streamable HTTP server with a bearer token in one command
(`claude mcp add --transport http … --header`, `codex mcp add --url … --bearer-token-env-var`).
A `kinglet mcp` bridge would need a binary on `PATH`, which the Mac app does not install. The URL
is stable in practice: the standalone server defaults to port 4870 and the Mac app reuses its
remembered port.

### Two levels, granted up front

An external agent has no Kinglet thread, so there is nowhere to show an approval. Instead of
approving each call, the user picks what the token may do when creating it:

| Tool group | Per-turn token | `read` | `triage` |
|---|---|---|---|
| list, search, read | yes | yes | yes |
| flags, moves (not to Trash), senders, Reply Later | approval | no | yes, no approval |
| move to Trash, delete, send | approval | no | no |
| ask the user | yes | no | no |

Everything a `triage` token can do is reversible inside Kinglet. Deleting and sending are not, so
no external level reaches them. Tools are still listed for every caller (the toolkit is registered
once); a refused call returns a tool error that names the reason.

### `McpCaller` is a union

`{ _tag: "thread", threadId }` or `{ _tag: "external", tokenId, name, level }`. `approved` takes
the request and whether a `triage` token may run it: thread callers keep the approval flow,
external callers pass or get the refusal. `ask_user` refuses external callers.

### Storage

Table `access_tokens (id, name, level, token_hash, created_at, last_used_at)`. The token is
`kinglet_` plus 32 random bytes in base64url; only its SHA-256 is stored, like the per-turn
tokens. `last_used_at` is written at most once a minute per token. Revoking deletes the row, so
the next call with that token fails. At most 20 tokens, names up to 60 characters.

### The setup command is built in the client

`agentAccess.list` returns the endpoint URL (from the HTTP server's address, as per-turn
endpoints already do). After creating a token the section shows it once with the two commands
filled in. For Codex the token goes in an environment variable, because its CLI reads it from
there.

## Risks / Trade-offs

- A leaked token gives read access to all mail from this machine → loopback only, hashed at rest,
  shown once, revocable, last use visible.
- A `triage` agent can reorganise a lot without asking → nothing it can do deletes or sends, and
  the README says to start with `read`.
- The Mac app's port can change when another process took it → the section always shows the
  current URL.
