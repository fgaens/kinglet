## Context

| Today | Source |
| --- | --- |
| `index.html` has an SVG icon only, no manifest, no Apple touch icon, no status bar meta | `apps/web/index.html` |
| `main.tsx` renders nothing until `prepareListener` answers; `detectListener` waits up to 10 s (`TIMEOUT_MS`), then shows "Kinglet is not reachable" without the host name and never retries by itself | `main.tsx`, `rpc/device.ts`, `RemoteRoot.tsx` |
| the remote listener answers 503 to everything while remote access is off; Tailscale Serve answers 502 when the loopback port does not answer | `RemoteListener.ts`, `RemoteRoutes.ts` |
| the remote CSP is `default-src 'self'; script-src 'self'; connect-src <origin> wss://<host>; …`, so workers and the manifest fall back to `'self'` implicitly | `remoteGuard.ts` |
| `HttpStaticServer` sets one `cacheControl` for every file and does not negotiate compression; the build is one 909 KB script and 37 KB CSS (239 KB and 7 KB Brotli) | `HttpApp.ts` `StaticRoute`, `apps/web/dist` |
| `Devices.renew` replaces `session_hash` when the session is older than 30 days, so any other holder of the old secret is signed out | `Devices.ts` |
| the 401 of `/api/device` is the text "Link this device first" | `RemoteRpc.ts` `linkFirst` |
| `notificationsSupported` is `"Notification" in window`, which is true in an iOS Home Screen app | `state/notifications.ts` |

Two jars can hold one device secret. macOS Safari copies its cookies into a web app made with Add
to Dock. iOS may do the same when adding to the Home Screen, or keep the jars apart; task 1.1
finds out. Either way, after 30 days the jar that renews first signs the other out without
explanation.

## Goals / Non-Goals

**Goals:** an installed Kinglet app on iPhone and iPad that opens fast, says clearly when the host
is unreachable, updates itself with the host, never keeps mail, and gives phase 6 a stable worker
to attach push to.

**Non-Goals:** see the [proposal](proposal.md).

## Decisions

### Manifest, icons and status bar

| File | Content | Cache-Control |
| --- | --- | --- |
| `/manifest.webmanifest` | `id`, `start_url`, `scope` `/`; `display` `standalone`; `name` and `short_name` "Kinglet"; light `theme_color` and `background_color`; icons 192, 512 and maskable 512 | `no-cache` |
| `/apple-touch-icon.png` | 180×180, opaque | `max-age=86400` |
| `/icons/*.png` | rendered once from `icon.svg` and committed | `max-age=86400` |

`pnpm --filter @kinglet/web icons` renders the PNGs from `assets/icon.svg` with `rsvg-convert`,
as the desktop app's `icon` script renders its `.icns`. The touch icon and the maskable icon get a
square background in the icon's colour; the maskable icon keeps the artwork inside its centre 80%.

`index.html` links the manifest and the touch icon and sets `apple-mobile-web-app-title`
"Kinglet". The status bar starts as `apple-mobile-web-app-status-bar-style` `default`, because
`black-translucent` draws white status text over the light theme's header. Two `theme-color` tags
with `prefers-color-scheme` media follow the system theme. `appearance.js` rewrites them to the
stored theme's background before the app starts, and the app rewrites them whenever the appearance
changes: with a mode picked by hand both tags get that mode's colour. Task 1.1 checks legibility of both styles in light and dark and
whether iOS applies a `theme-color` change at runtime in a Home Screen app; the design switches
to `black-translucent` only if `default` is unreadable in dark mode.

### The service worker

`/sw.js`, scope `/`. The path and scope never change, because phase 6's push subscription belongs
to this registration.

| Where | Registers |
| --- | --- |
| remote address, `display-mode: standalone`, device linked | yes |
| Safari or another browser tab | no |
| administrative address | no |
| Electron (user agent contains `Electron`) | no |

So desktop browser tabs and the desktop app see no worker. A Mac web app made with Add to Dock is
standalone and does register.

| Request | Strategy |
| --- | --- |
| navigation | network. On a network error, after 4 seconds, or on any status outside 200–299 other than a redirect (Tailscale's 502, the listener's 503, a 403 from the host check), the precached `index.html` |
| build file in the precache | the precache |
| build file missing from the precache | the network |
| `/api/*`, `/ws`, anything else | not intercepted |

- The Vite plugin writes the build id and the precache list (HTML, scripts, styles, icons,
  manifest, `appearance.js`) into `dist/build.json` as `{ "build", "precache" }`, and from there
  into `sw.js`. The build id is a digest of the precached files. The plugin then marks each page
  with `<meta name="kinglet-build">`, so the page knows its own build. The worker's code lives in
  `src/worker/serviceWorker.ts` as a self-contained function; the plugin writes its source with the
  build id and list as arguments. Install precaches with `cache: "reload"` and calls `skipWaiting`
  once every file is stored; a missing file fails the install. Activate deletes caches of other
  build ids, then calls `clients.claim`.
- A redirect answer to a navigation passes through. Without a cached page the worker passes the
  network's error answer on.
- The worker stores only the precache list's responses. No mail, session or API answer is in any
  cache. The precached `index.html` keeps the remote listener's headers, including its CSP.
- When it serves the cached shell for a failed navigation, the worker remembers the reason for
  that client (`resultingClientId`): network error, timeout or the status. The page asks for it
  with `postMessage({ type: "kinglet.launch" })` on start and waits at most 500 ms; without a
  controlling worker it does not ask.

### Updates, kill switch and removal

| Event | Action |
| --- | --- |
| reconnect, or `visibilitychange` to visible (installed app only) | the page reads `GET /api/device`; when `session.build` differs from its own build id, it calls `registration.update()` |
| `controllerchange` (new worker active) | when a worker controlled the page before and the page's build differs from the host's: reload, unless compose or Focus & Reply is open; then "Update ready · Reload". The first worker taking over a page reloads nothing |
| a lazy chunk fails to load | reload once; the second failure in a row shows the error. Applies everywhere, also on the desktop |
| a later build drops the worker | it still serves `/sw.js`, as a kill switch that deletes every Kinglet cache, calls `registration.unregister()` and reloads its clients. Such a build passes `staticDelivery({ worker: "remove" })` |
| 401 from `/api/device` or the socket, sign-out, revocation | the page calls `registration.unregister()` and `caches.delete()` for each Kinglet cache, and removes `kinglet.lastHost` |

The server reads `build.json` from the web build at start and returns it as `DeviceSession.build`,
or `null` when no build is served. The field is optional, so a client still decodes the session of
an older host, and a 401 without a body reads as `signedOut`.

### Remote CSP

The remote listener's CSP gains `worker-src 'self'; manifest-src 'self'`. They match the implicit
fallback today, and make the intent explicit and testable. The cached shell carries this header,
because it is stored from the remote listener's own response.

### Launch and the unreachable screen

| Launch | Shown |
| --- | --- |
| until the device check answers | the static splash in `index.html`: logo and "Connecting…" |
| shell from the cache after a failed navigation | "Kinglet is not reachable" at once, with the host name and last contact from `kinglet.lastHost`, "Check that Tailscale is on and Home Mac is awake. If its address changed, open the new address in Safari and add Kinglet again", and Retry. The device check runs in the background |
| shell from the network, device check fails | the same screen after at most 4 seconds (remote `detectListener` timeout; the administrative address keeps 10 seconds), with the reason the check saw |
| host answers | the Inbox, or Link this device on 401 |

The screen names the reason: no connection, no answer within 4 seconds, Kinglet not running (502),
remote access off (503), the address refused (403) or another status. It retries by itself every
30 seconds while in front, on `online` and when the app returns to the front. The address advice
is the same in a Safari tab. Worst case for a sleeping host: 4 seconds of navigation timeout, then the
screen at once, within the 5 seconds the spec asks for.

### Install hint

The link screen shows the hint instead of the form when the page is not standalone on an iPhone
or iPad (`navigator.maxTouchPoints > 1` with an iPhone, iPad or Mac user agent):

| Detected | Hint |
| --- | --- |
| Safari (`Version/… Safari/`) | "Add Kinglet to your Home Screen first: tap Share, then Add to Home Screen. Open it from the Home Screen and link it there. Don't see Add to Home Screen? Open this page in Safari." |
| Chrome, Edge or Firefox (`CriOS`, `EdgiOS`, `FxiOS`) | "Add Kinglet to your Home Screen first: open the browser's Share menu and choose Add to Home Screen. Open it from the Home Screen and link it there." |
| an in-app browser view (no `Safari/` token and not standalone) | "This view can't add Kinglet to the Home Screen. Open this address in Safari." |

**Link in this browser instead** continues with the form. The installed app shows the form with
the default name "Kinglet on iPhone" or "Kinglet on iPad"; an iPad that reports a Mac user agent
is recognised by `maxTouchPoints > 1`. Each install is its own device.

The installed app is bound to the address it was added from. Cookies, the worker and the
manifest's scope all belong to that origin. When the host's tailnet name changes, the old icon
reaches nothing; the user adds Kinglet again from the new address and links it. The README says
so.

### A secret held by two apps

Chosen: detect and explain. The `devices` table gains `previous_session_hash`. Renewal moves the
current digest there and writes the new one with `session_issued_at`. It renews only while the
presented secret is still the current one, so two tabs of one browser that renew at the same time
renew once; the other tab gets the session without a new cookie. The window is a setting of
`Devices` (`PreviousSecretGrace`) so tests can shorten it.

| Secret presented | Within 60 s of the renewal | Later |
| --- | --- | --- |
| current | accepted | accepted |
| previous | accepted, without another renewal (a request of the same jar in flight); a renew request gets the session without a cookie | 401 `{ "reason": "replaced" }` |
| other | 401 `{ "reason": "signedOut" }` | the same |

The app that receives `replaced` shows Link this device with "Another Kinglet app on this device
renewed this link. Link this app on its own." Linking it creates a second device on the host, which
is what each install should be. A longer grace period was rejected: it only delays the sign-out
by its length and still ends without an explanation. The migration is additive and older builds
ignore the column.

### Static delivery and lazy chunks

- The Vite plugin writes `.br` (quality 11) and `.gz` (level 9) next to every text file over 1 KB
  with `node:zlib`, and prints the Brotli size of the entry chunk with its static imports and of
  each lazy chunk. There is no failing budget.
- The remote listener's static route serves `file.br` or `file.gz` when the request accepts it,
  with `content-encoding` and `vary: accept-encoding`, and sets: `/assets/*`
  `public, max-age=31536000, immutable`; `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest`,
  `/build.json`, `/appearance.js` and the page served for a client route `no-cache`; icons
  (`/icons/*`, `/apple-touch-icon.png`, `/icon.svg`) `max-age=86400`; any other file `no-cache`.
  Only text files (HTML, scripts, styles, JSON, SVG, the manifest) are served compressed. Static
  files need no device session. The administrative listener keeps today's static route.
- `SettingsOverlay`, `AssistantPanel`, `FocusReply`, `AddAccountDialog` and `OAuthSignIn` load
  with `React.lazy`. `MarkdownPreview` already does. Each mounts when first opened and stays
  mounted, so later closes keep their animation. Until its chunk arrives, an overlay or the
  assistant pane shows "Loading…". The desktop app loads the build over HTTP from the server, so
  the chunks resolve as they do in a browser.

### Notifications on iPhone and iPad

`notificationsSupported` is false when `navigator.standalone` is defined and
`navigator.maxTouchPoints > 1`. In a Home Screen app WebKit shows notifications only through a
service worker, and Safari there has no `Notification`. The bell and the Settings switch, with its
"This device" heading, are hidden. A desktop browser without `Notification` still shows the switch
disabled.
Phase 6 adds **Enable alerts**.

### Effects on the desktop

| Effect | Visible |
| --- | --- |
| Settings, the assistant panel, Focus & Reply and account setup load on first open | a short load from loopback the first time |
| the remote listener compresses and caches static files, including for Electron's remote mode | no |
| the remote CSP's two explicit directives | no |
| renewal accepts the previous secret for 60 seconds and explains a replaced secret | only for a Mac web app made with Add to Dock |
| manifest and touch icon links in `index.html` | no, unless installed |
| the "Connecting…" splash until the device check answers | for a moment, instead of a blank window |
| a failed lazy chunk reloads the page once | only after an update while the window is open |

### Phase 6 notes

- Push attaches to this worker's registration; `/sw.js` and scope `/` must not move.
- iOS and iPadOS 18.4 added Declarative Web Push, where the push message itself describes the
  notification and the worker need not run. Phase 6 should weigh it against a worker `push`
  handler. Nothing here depends on either.
- Tapping an alert while the route is down lands on the unreachable screen from the cached shell.

### Test strategy

| Level | What |
| --- | --- |
| contracts | `DeviceSession.build` and the 401 body round-trip |
| server | `staticAssets.test.ts`: each encoding, a missing `.br`, cache headers per path on the remote listener, the administrative listener unchanged, files served without a device cookie, `/api/*` still `no-store`, the CSP's `worker-src` and `manifest-src`. `deviceSession.test.ts`: the renewal table with the 60-second window, `replaced` and `signedOut` bodies, the migration on an existing profile. `remoteSocket.test.ts`: a socket upgrade with the previous secret after 60 s is refused |
| web | `serviceWorker.test.ts` with a fake `self`, `caches` and `fetch`: each navigation fallback (error, timeout, 502, 503, 403), precache hit and miss, pass-through of `/api/*` and `/ws`, no non-build response stored, the cached shell's CSP header, cleanup on activate, the kill switch, and the written script running on its own. `install.test.tsx`: head tags, splash, manifest and icon sizes, `theme-color` updates, each hint row, standalone, the default names, registration only where the table says. `homeScreen.test.tsx`: unreachable at once after a cached shell, the 4-second remote timeout, the 30-second retry, build id comparison and `registration.update()`, reload and the compose banner, removal on 401, revocation and sign-out, the reload after a failed chunk. `linkDevice.test.tsx`: the replaced text. `notifications.test.tsx`: no bell or switch on iPhone and iPad |
| manual | task 1.1 and task 5.2 on a real iPhone, iPad and Mac |

### Requirements modified on top of unarchived changes

`device-pairing` "Device session" and `remote-access` "Remote surface" start from
[`add-device-pairing`](../add-device-pairing/specs/). `notifications` "Opt-in desktop
notifications" starts from `openspec/specs`. Apply this change after phases 3 and 4 are archived
and after `add-mobile-web-client`; its deltas validate now.

## Risks / Trade-offs

- **iOS differs from the assumptions** → task 1.1 runs before any web task.
- **A stale cached shell talks to a newer host** → navigation goes to the network first, the
  build id check updates the worker, and a failed chunk reloads once.
- **A worker outlives the feature** → every later build serves `/sw.js`, as a kill switch if
  needed.
- **Mail on a lost phone** → nothing is cached by the worker. Memory and screenshots remain, as
  phase 3 states.
- **A renamed address strands the icon** → the unreachable screen and the README say to add it
  again.

## Migration Plan

Apply after phases 3 and 4 are archived and after `add-mobile-web-client`. Migration
`0028_device_previous_session` is additive. Rolling back to a build from before this change
leaves an installed worker in place: that build answers `/sw.js` with its HTML fallback, the
browser's update check fails and keeps the worker, which still loads pages from the network first
and fetches any file it did not precache. The older page does not unregister it on sign-out. It
disappears when a later build serves its kill switch, or when the user removes the app from the
Home Screen.

## Open Questions

None.
