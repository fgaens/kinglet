## Context

`HostGuard` rejects foreign `Host` names and `/ws` rejects foreign `Origin`s. A request without
`Origin`, which every non-browser client can send, reaches all RPCs. The data directory is `0700`, so
the socket is the only way in for other accounts on the Mac and for other devices.

## Decisions

- **One key, kept in the secret store.** `app-key` holds 32 random bytes in base64url, created when
  it is missing or malformed. A fixed key keeps a browser signed in across server restarts, which
  `pnpm dev` does on every saved file. Deleting the file and restarting signs every browser out.
- **Not a cookie.** Browsers send a cookie to every port of a host, so a page from another local
  server I open, such as an agent's dev server on `localhost:3000`, would receive it. The client
  keeps the key in `localStorage`, which is separate per address and port, and offers it as the
  WebSocket subprotocol `kinglet-key.<key>` next to `kinglet`. The server's WebSocket library picks
  the first offered protocol, `kinglet`. Compared in constant time on SHA-256 digests.
- **The key after `#`.** The server logs `Sign in from a browser: http://<host>:<port>/sign-in#key=…`
  at start. `/sign-in` is a client route: the client stores the key and replaces the address with
  `/`. The fragment never reaches a server, a proxy log or a `Referer`.
- **The Mac app reads the link from the log.** It leaves the line out of its own output and error
  dialogs, accepts only a link for its own address and loads it in its window. `scripts/dev.ts`
  rewrites the address to the Vite server; Vite has `strictPort` so that address is right.
- **A probe for the sign-in screen.** A browser can't read why a WebSocket upgrade failed. After a
  failed connection the client asks `/api/session` with its key; on 401, or without a key, it shows
  the sign-in screen.
- **Vite denies `.kinglet-dev`.** Vite serves any workspace file under `/@fs`, including the dev data
  folder. The deny list repeats Vite's defaults, because setting it replaces them.

## Risks

- The link is in the browser history, which may sync to other devices. The key is useless without
  network access to the server.
- A script running in Kinglet's page can read the key. Such a script can already use the open
  socket.
- The key is a file next to the mail passwords. A program that can read it could already read those.
