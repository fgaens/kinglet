## Why

With [`add-mobile-web-client`](../add-mobile-web-client/proposal.md) the Inbox fits an iPhone, but
only in a Safari tab. Adding it to the Home Screen today gives a screenshot icon, no app identity,
a blank page for up to 10 seconds when the host is unreachable and a 946 KB uncompressed first
load. Phase 6 of the [linked mail host](../../ideas/linked-mail-host.md) sends push to an installed
Home Screen web app with a service worker, so phase 5 has to install one that push can use later
without moving it.

## What Changes

- **Manifest and icons**: `id`, `start_url` and `scope` `/`, standalone display, PNG icons and an
  Apple touch icon, a status bar style and `theme-color` that stay legible in light and dark.
- **A minimal service worker** at `/sw.js` with scope `/`, registered only in the installed app on
  the remote address once the device is linked. It precaches the build. Page loads go to the
  network and fall back to the cached shell on a network error, after 4 seconds, or on any non-2xx
  answer such as Tailscale Serve's 502 or the remote listener's 503. A precache miss goes to the
  network. It never stores mail or API answers.
- **Updates and removal**: `/api/device` reports the build id. On reconnect and when the app
  returns to the front, a different id triggers `registration.update()` and a reload once the new
  worker takes over. Every later build serves `/sw.js`; a build without the worker serves a
  kill-switch worker that deletes its caches and unregisters. A 401, sign-out or revocation
  unregisters the worker and deletes its caches.
- **Unreachable launch**: when the shell came from the cache because the network failed, the app
  shows "Kinglet is not reachable" with the host name and last contact at once, and keeps probing.
  Otherwise the remote device check times out after 4 seconds. A static "Connecting…" splash
  replaces the blank page.
- **Install hint** on the link screen, worded for Safari, other browsers and in-app browser views,
  which cannot add to the Home Screen.
- **Two cookie jars, one device**: a renewal makes the other jar's copy of the secret fail with a
  "linked again in another app" answer, and that app asks to be linked on its own.
- **Static delivery**: the remote listener serves precompressed Brotli and gzip files with
  long-lived caching of hashed assets. Settings, the assistant panel, Focus & Reply and account
  setup load on demand. The build reports compressed sizes without a hard budget.
- The remote CSP names `worker-src 'self'` and `manifest-src 'self'`. In-page notifications are
  not offered on iPhone and iPad.

## Non-goals

- Web Push, Declarative Web Push, **Enable alerts** and opening an alert while the app is closed
  (phase 6).
- An offline mailbox. The worker caches the app, never mail.
- One installed app that follows a renamed host address. A new address needs a new install.
- A hard size budget gate. Sizes are reported.
- Registering the worker in desktop browser tabs, on the administrative address or in the desktop
  app.

## Capabilities

### New Capabilities

- `home-screen-app` — the manifest and icons, the service worker, its update and removal, the
  unreachable launch, the install hint, the address binding and static delivery.

### Modified Capabilities

- `device-pairing` — "Device session" handles a secret held by two apps. From the unarchived
  `add-device-pairing` change.
- `remote-access` — "Remote surface" restricts workers and the manifest to the remote address.
  From the unarchived `add-device-pairing` change.
- `notifications` — no in-page notifications on iPhone and iPad.

## Impact

- `packages/contracts`: `DeviceSession` gains an optional `build: string | null`, and the 401 of the device
  endpoints gains a body `{ reason: "signedOut" | "replaced" }`.
- `apps/server`: migration `0028_device_previous_session` adds `devices.previous_session_hash`.
  `Devices` checks it. The remote static route serves `.br` and `.gz` siblings with cache headers
  and reads the build id from the web build. The remote CSP gains two directives.
- `apps/web`: manifest, icons, `/sw.js` and its registration, update and removal, the splash,
  the unreachable launch, the install hint, the replaced-session text, lazy chunks, and the
  notification gate.
- `apps/web` build: a Vite plugin without new dependencies that writes the `.br` and `.gz` files,
  the build id and the precache list, and prints compressed sizes.
- `apps/desktop`: no change. The Electron window registers no worker.
