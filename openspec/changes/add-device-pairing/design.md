## Context

The server has one HTTP listener with four kinds of traffic and one credential.

| Route | Today | Who may use it |
| --- | --- | --- |
| `/ws` RPC socket | `HostGuard` checks a loopback `Host`, `isAllowedOrigin` checks the origin, `kinglet-key.<key>` subprotocol | anyone with the sign-in key |
| `/api/session` | bearer probe of the sign-in key | the web client's sign-out check |
| `/mcp` | agent turn tokens or agent access tokens, no browser `Origin` | agents |
| OAuth callback | none, state checked by `OAuthLogins` | the provider redirect to loopback |
| `/` static | none | anyone who can reach the port |

The sign-in key is a full administrative credential. [`AppKey`](../../../apps/server/src/http/AppKey.ts)
keeps it in the file-based `SecretStore` inside the data directory, so a copied profile copies
it. `server.getInfo` returns the data directory. [`lockProfile`](../../../apps/host/profile.ts)
creates `userdata/profile-id` under the lock and returns only a release function. The desktop
[request filter](../../../apps/desktop/src/hostClient.ts) blocks only `127.0.0.1` requests that
do not match the active origin. Permission handlers are set on `session.defaultSession`. The
window has no preload script and runs sandboxed with context isolation.
[`scripts/dist.ts`](../../../apps/desktop/scripts/dist.ts) already sets the
`enableCookieEncryption` fuse, which exists in the installed app-builder-lib 26.18.0.

Agent turns run on the host with built-in tools off: Claude gets `tools: []` and Codex gets its
built-in features disabled and a read-only sandbox. They still spend the host user's
subscription.

Tailscale Serve, checked in `ipn/ipnlocal/serve.go` on main:

| Behaviour | Consequence |
| --- | --- |
| keeps the original `Host` for TCP backends (`r.Out.Host = r.In.Host`) and sets `X-Forwarded-Host`, `-Proto` and `-For` | the exact host check works, and a route pointed at 4870 hits the existing 403 |
| always strips client-supplied `Tailscale-User-*`, `Tailscale-Headers-Info` and `Tailscale-Funnel-Request` | the headers that arrive through Serve are Tailscale's own |
| sets identity headers only for untagged tailnet users | the tailnet login is optional |
| sets `Tailscale-Funnel-Request: ?1` on Funnel traffic | Funnel can be refused |
| uses `httputil.ReverseProxy` | WebSocket upgrades pass |

`ts.net` is on the Public Suffix List, so every node in a tailnet is the same site.
`SameSite=Strict` therefore does not stop requests from another node such as
`printer.tailnet-example.ts.net`. Still unverified: how the bare `tailscale serve --bg <port>`
maps to `:443`, whether the host can reach its own Serve address in the App Store build, and
whether Funnel reuses the Serve entry. Task 1.1 checks them.

## Goals / Non-Goals

**Goals:** a second Mac and a desktop browser use the host over one private HTTPS address with
their own revocable sessions. The administrative surface does not change and cannot be reached
through that address. Later clients (phase 5 mobile web, phase 9 native) reuse the listener,
pairing, the device registry and the permission check.

**Non-Goals:** see the [proposal](proposal.md). This design adds no route management, no
discovery service, no settings revisions and no push subscriptions.

## Decisions

### Phase 3 serves a second Mac and a desktop browser

The pilot's phone flow needs a mobile layout, a manifest, a service worker and push. Those are
phases 5 and 7. A second Mac running the desktop app and a desktop browser can use the existing
web client. They exercise the whole boundary: the route, pairing, sessions, permissions and
revocation. A phone browser can pair through the same flow, but nothing is built for it.
Approval grants `mail` rather than every device having it, so phase 5 can add a read-only
permission without a migration.

### A second listener with its own router

When remote access is configured, the server starts a second `NodeHttpServer` on
`127.0.0.1:<port>` in the same scope. It uses a separate `HttpRouter` instance, so no
administrative route can be registered on it by accident.

| Path | Remote listener | Administrative listener |
| --- | --- | --- |
| `/` static web client | yes, with the CSP below | yes |
| `/ws` | device cookie, `DeviceRpcs` | sign-in key, full group |
| `GET /api/remote/probe` | random value per start | 404 |
| `POST /api/pair`, `GET /api/pair`, `POST /api/pair/collect` | yes | 404 |
| `GET /api/device`, `POST /api/device/renew`, `POST /api/device/sign-out` | yes | 404 |
| `/api/session`, `/mcp`, OAuth callback, every other path | 404 | unchanged |

The CSP is `default-src 'self'; script-src 'self'; connect-src <origin> wss://<host>;
img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https:; font-src 'self' data:
https:; media-src https:; object-src 'none'; frame-ancestors 'none'`. Scripts and connections
stay on the remote address. Images, styles, fonts and media are wider because the sanitized mail
frames are `srcdoc` documents that inherit the page's policy on top of their own, and they need
inline styles, `data:` images and, when the user loads remote content, `https:` resources. The
appearance script that runs before the first paint is the static file `/appearance.js` instead
of an inline script, so `script-src 'self'` covers it. API responses carry
`cache-control: no-store` and `referrer-policy: no-referrer`.

**Port lifecycle.** The port defaults to 4871 and is configurable. It never moves by itself,
because the Serve configuration names it. While remote access is configured, the server holds
the port. While it is off, every request gets 503, so another local program cannot take the port
and receive the forwarded traffic. Removing the configuration releases the port. Turning it on
is refused when `KINGLET_HOST` is not loopback, because that server already exposes the
administrative listener. The external address may carry a port such as `:8443`, so an existing
`:443` Serve entry stays. Settings shows `tailscale serve --bg --https=<external port> <port>`
to add the forwarding and the matching `off` form to remove it. Task 1.1 confirms the exact
syntax.

Alternatives considered:

- **One listener with a path prefix or a `Host` switch.** Every route would need to decide again
  whether it is remote. A mistake in one route would expose the administrative API. Rejected.
- **Binding to the tailnet interface.** That needs TLS in Kinglet and binding outside loopback.
  Phase 1 forbids the latter for the managed host. Rejected.
- **Tailscale identity as the credential.** Any local process can send those headers to a loopback
  port, tagged nodes have none, and it ties the design to one route. Rejected as the
  authorization source. It is used only as an extra binding, described below.

### Host, origin and Funnel before anything else

The remote router's first middleware answers 403 when one of these holds:

- `Tailscale-Funnel-Request` is present. The listener records the time so that the block can say
  "Funnel is on".
- `Host` differs from the configured host and port, compared case-insensitively.
- An `Origin` is present and differs from the configured origin.
- `Origin` is missing on a socket upgrade or on a method other than `GET` and `HEAD`.

`GET` is exempt from the origin check, so no `GET` issues, renews or ends a session or changes
state. The probe compares the body of `GET <origin>/api/remote/probe`, fetched without cookies,
with the listener's random value. A 403 from port 4870 or any other body means that the route
does not reach this listener.

### An allowlist that cannot silently grow

`packages/contracts` gets an exhaustive `Record<KingletRpc tag, "local" | "mail" | "assistant">`.
A new RPC does not compile until someone classifies it. `DeviceRpcs` is
`KingletRpcs.omit(...local tags)`, so the remote socket does not even decode local procedures.
A contract test asserts the exact local and assistant sets.

| Class | RPCs |
| --- | --- |
| local | `server.getInfo`, `environment.rename`, `settings.update`, `accounts.addImap`, `accounts.discover`, `accounts.remove`, `accounts.setSignature`, `accounts.setColor`, all `oauth.*`, all `agentAccess.*`, `writingStyle.learn`, and the new `remoteAccess.*` and `devices.*` |
| assistant | all `threads.*`, `agent.events`, `triage.run`, `rules.run`, `replyLater.draft`, `replyLater.draftAll`, `screener.suggest`, `senders.suggest`, `usage.refresh` |
| mail | everything else, including `mail.send`, `messages.*`, `settings.get`, `environment.get` and `environment.events` |

`assistant` stays separate and off by default. An agent turn spends the host's subscription, and
the device chooses the thread's runtime mode, including `full-access`. `notifications.events` is
`mail`, but a device without `assistant` receives only its `NewMail` notifications, because a
`ThreadAttention` notification carries the conversation's title and message.

### Socket binding at upgrade, never from messages

Effect's `RpcServer` merges each message's headers with the upgrade request's headers before
middleware sees them. A client could therefore inject a cookie or identity header into a message.
The device is resolved once, in the `/ws` upgrade handler: the session digest is checked against
the `devices` table, then, in one synchronous step, the device registry checks the device against
its live map and registers the socket under it. The upgrade's fiber carries that socket, and the
protocol records it under the connection's client id from the first message the fiber delivers.
The `DeviceAccess` middleware looks the socket up by client id only, then checks that the socket
is still registered, that its device still exists and that both the device's current
permissions and those it opened with allow the call. Revoking a device first drops it from the
live map and takes its sockets, then deletes the row, so a socket that opens just before a revoke
is either refused or registered in time to be closed. Task 4.6 includes a test that injects
another device's cookie into message headers.

### Pairing: a host-opened window, a typed code and an atomic hand-off

| Step | Device (remote listener) | Host (administrative socket) |
| --- | --- | --- |
| 0 | | **Link a device** calls `devices.openPairing`. The window closes after 5 minutes, on close or disconnect, or after 5 wrong codes. |
| 1 | `POST /api/pair { name }` returns `{ code, expiresIn }` in seconds and sets `__Host-kinglet-pairing`. It records the user agent and, when present, `Tailscale-User-Login` and `X-Forwarded-For`. | |
| 2 | polls `GET /api/pair`: pending, approved, denied or expired. No state change. | the user types the code. `devices.match { code }` returns the request's name, browser, login and source address. |
| 3 | | confirm calls `devices.approve { requestId, assistant }`. One transaction counts the devices and inserts the row; the request moves from pending to approved. |
| 4 | `POST /api/pair/collect` with the pairing cookie and the exact origin. It moves the request from approved to collected in one step, writes the session digest and sets `__Host-kinglet-device`. | the device shows as linked |

An approved row that nobody collects within 60 seconds is deleted. Requests live in memory, so a
restart drops them. Limits: 3 pending and 10 per rolling 10 minutes per listener. Every request
arrives from Tailscale on loopback, so a per-IP limit would mean nothing. Names are 1 to 64
characters, and `\p{Cc}` and `\p{Cf}` are rejected so bidi overrides cannot disguise a name.

Typing the code proves that the person at the host sees the requesting screen. The window means
that an unsolicited request finds nothing to attach to unless the user is linking at that moment.
The source address and tailnet login let the user tell a neighbouring node's request from their
own. The sign-in key never takes part, and there is no QR code in this phase.

### Device session

`__Host-kinglet-device` holds a 32-byte random secret: `Secure; HttpOnly; SameSite=Strict;
Path=/`, with no `Domain` and `Max-Age=34560000` (400 days, Chromium's cap). The server enforces
the 90-day idle limit from `last_used_at` and has no absolute limit. `GET /api/device` reports
`renew: true` when the cookie was issued more than 30 days ago, and the client then calls
`POST /api/device/renew`. Only collect and renew set the cookie, and both are `POST` with the
exact origin. The `devices` table stores `sha256(secret)`, the instance id, the name, the
permissions, the user agent, the tailnet login, `created_at`, `collected_at` and `last_used_at`,
which is written at most once a minute. When a login was stored, every upgrade and `POST` must
carry the same `Tailscale-User-Login`. Serve strips forged copies. A local process could forge
it, but would still need the cookie.

For Electron, the window loads the host's origin in the persistent partition
`persist:remote-host`, which stores the cookie like any browser. The cookie-encryption fuse is
already on, so Chromium encrypts that store with the macOS keychain. The fuse is one-way: turning
it off later would make every stored cookie unreadable. Alternatives considered:

- **Bearer token in `localStorage`**, like the sign-in key. Any script injection could read it.
  Rejected.
- **Keychain token injected through `webRequest` headers.** It adds a desktop-only credential
  path that the browser cannot share, and the page can still act with it. Rejected for the pilot.

### CSRF relies on the exact origin

`SameSite=Strict` does not separate nodes of one tailnet, so it is not counted as a defence. Every
state change is either an RPC on a socket or a `POST`. Both require the exact `Origin`. Socket
upgrades without it are refused, which blocks cross-site socket hijacking. `GET` never changes
state.

### Revocation closes sockets

Revoke, sign-out, a permission change, turning remote access off and an invalid instance each
update the row and the registry. The registry then interrupts the bound sockets' scopes. The
middleware rechecks the registry for every call, which covers the time before the interrupt.
The revoke confirmation says that revocation cannot remove what the device already received.

### Copy detection by instance, not by one reset transaction

`lockProfile` reads `userdata/instance.json` (`{ "id": uuid, "machine": hex }`) under the lock.
`machine` is `sha256(profileId + ":" + hardwareId)`. The hardware id is the `IOPlatformUUID` from
`ioreg -rd1 -c IOPlatformExpertDevice` on macOS and `/etc/machine-id` on Linux. A missing file
sets the current machine as the baseline. A different digest writes a new instance id. Without a
hardware id the instance is `null` and remote access cannot be configured.

Each item records its instance, and a mismatch makes it invalid on its own:

| Item | Instance stored in | When it does not match |
| --- | --- | --- |
| device | its row | it does not authenticate; deleted when possible |
| remote access | `remote-access.json` | it counts as unconfigured; the port is not held and the moved notice shows once |
| sign-in key | `app-key-instance` next to `app-key` in the secret store | a new key is written before serving |

Cleanup is best effort, and validity never depends on it. A crash midway leaves invalid items
that stay invalid. A pre-existing key or setting without an instance adopts the current one.

Replacing the sign-in key does not protect the original: whoever holds the copy already holds
the original's key. It keeps a credential that travelled with the profile, such as an old backup
or a browser on the old machine, from opening the new host. Agent access tokens are not
replaced. They work only on the loopback MCP endpoint of the machine that runs the host, and a
legitimate move would otherwise break every agent configuration.

### Desktop: a third mode with one saved host

| Mode | Server | Window origin | Storage |
| --- | --- | --- | --- |
| App-owned | utility process | `http://127.0.0.1:<port>` | default session |
| Background | LaunchAgent | `http://127.0.0.1:<port>` | default session |
| Remote | none | `https://home-mac.tailnet-example.ts.net` | `persist:remote-host` |

`userData/remote-host.json` holds `{ selected: "local" | "remote", host: { url, environmentId,
name, lastContactAt } | null }` and is written atomically with mode 0600. The lifecycle gains
`remote()`. It stops the child, sets the active origin and creates the window in the partition.
That partition gets the same permission handlers. In remote mode the request filter blocks
`localhost`, `*.localhost`, all of `127.0.0.0/8`, `[::1]`, `0.0.0.0` and `[::]`. After the window
connects, the main process reads `GET /api/device` through the partition's `fetch`, which needs
no origin. The response holds the environment id. The saved host is reconciled by that id: the
same id at a new address updates the address, and a different id at the saved address stops with
a mismatch. Forget runs `POST /api/device/sign-out` from the host's own page through
`webContents.executeJavaScript`, so the request carries the page's origin. A main-process request
would carry none and be refused. Forget then clears the partition. Connect to Existing Host stays
disabled while Run in Background is on.

### Web

`GET /api/device` tells the client where it runs. A 404 means the administrative listener and
the existing key flow. A 401 means the link screen. A 200 gives the device and its permissions
through a `deviceAtom`. Sections whose content is host-only show "Managed on <name>" instead of
read-only views. `takeKeyFromUrl` does nothing on the remote listener. About reads the version
from `environment.get` on a device.

### Requirements modified on top of unarchived changes

`server-runtime` "Sign-in key" starts from the text in
[`add-background-mail-host`](../add-background-mail-host/specs/server-runtime/spec.md).
`settings` "Environments section" and `host-environments` "Environment name" start from
[`add-mail-host-environments`](../add-mail-host-environments/specs/). `server-runtime`
"Local-only listener", `settings` "About section" and `app-shell` "Connection state" start from
`openspec/specs`. Archive phases 1 and 2 first.

## Risks / Trade-offs

- **Unverified Serve details** → task 1.1 checks the `:443` mapping, the self-probe in the App
  Store build and whether Funnel reuses the entry. If the self-probe fails, report the last
  device contact instead. Funnel is refused either way.
- **Tailnet neighbours reach the link screen** → they learn that Kinglet runs there. They can
  pair only during an open window and only if the user types their code after seeing their
  login and address.
- **Local processes can reach the remote port with forged headers** → they still need a device
  cookie. Phase 1 already trusts processes that can read the user's files.
- **A paired device holds mail** → browser caches, screenshots and open windows survive
  revocation. API responses are `no-store`, and the confirmation says so.
- **The host serves the device's code** → a compromised host can serve any script to its
  devices. In Electron, the sandbox, context isolation and the absence of a preload keep it away
  from the second Mac's files.
- **Hardware ids change for real** → a logic-board replacement or a VM clone looks like a copy.
  The cost is pairing again, and Environments explains why.

## Migration Plan

Archive `add-background-mail-host` and `add-mail-host-environments` first. This change adds one
additive `devices` migration, `userdata/instance.json`, `remote-access.json` and the
`app-key-instance` secret. Remote access starts unconfigured for everyone. Existing profiles adopt
the current machine without a reset or a new key. To roll back, remove the remote access
configuration and the Serve forwarding before starting an older build. An older build ignores
the new files and the table.

## Open Questions

- Whether the device-name field on the second Mac should default to the computer name, supplied
  by the desktop, instead of the browser and operating system. Either fits the spec.
