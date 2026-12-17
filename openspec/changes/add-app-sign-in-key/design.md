## Context

`HostGuard` rejects foreign `Host` names and `/ws` rejects foreign `Origin`s. A request without
`Origin`, which every non-browser client can send, reaches all RPCs. The data directory is `0700`, so
the socket is the only way in for other accounts on the Mac and for other devices.

## Decisions

- **One key, kept in the secret store.** `app-key` holds 32 random bytes in base64url, created when
  it is missing or malformed. A fixed key keeps a browser signed in across server restarts, which
  `pnpm dev` does on every saved file. Deleting the file and restarting signs every browser out.
- **A cookie, not a header.** Browsers send cookies with the WebSocket handshake, so the web client
  needs no change to connect. The cookie is `HttpOnly`, `SameSite=Strict`, `Path=/`, kept for 400
  days, and named `kinglet_key_<port>` so servers on other ports don't overwrite each other.
  Compared in constant time.
- **The link is printed, not stored elsewhere.** The server logs
  `Open http://<host>:<port>/sign-in?key=…` at start. The Mac app finds the key in that line,
  leaves the line out of its own output and error dialogs, and loads the link in its window.
  `scripts/dev.ts` rewrites the address to the Vite server, which proxies `/sign-in`.
- **A probe for the web client.** A browser can't read why a WebSocket upgrade failed. After a failed
  connection the client asks `/api/session`; on 401 it goes to `/sign-in`, which explains where to
  find the link.

## Risks

- The key is in the browser history through the link's query string. The redirect sets
  `Referrer-Policy: no-referrer`. Anyone who can read the history can read the data directory too.
- The key is a file next to the mail passwords. A program that can read it could already read those.
