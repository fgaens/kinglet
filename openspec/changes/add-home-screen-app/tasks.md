## 1. Prove the installed app

- [ ] 1.1 Serve a scratch page with a manifest, an Apple touch icon, a `/sw.js` that precaches it
  and falls back on errors, and a `__Host-` cookie set by `POST`, through Tailscale Serve. On a
  real iPhone and iPad (current and previous major iOS and iPadOS) and a Mac, record: whether Add
  to Home Screen copies Safari's cookies into the app, shares them or starts empty; that macOS
  Safari's Add to Dock copies them; that the app's cookie survives killing the app and restarting
  the device; the legibility of `default` and `black-translucent` in light and dark, and whether a
  runtime `theme-color` change applies in the Home Screen app; launch timings with Tailscale off
  and with the host asleep; what Tailscale Serve answers when the loopback port is closed, and that
  the worker replaces it; whether a worker update is found and applied while the app is in the
  background; `navigator.standalone` and `maxTouchPoints` on iPadOS in Safari and installed;
  whether `new Notification()` fails in the Home Screen app; that a `target="_blank"` link in a
  sandboxed mail frame opens Safari from the app; that a browser view inside another app offers no
  Add to Home Screen; and that the cached page keeps its CSP header. Update the design before task
  2 if any result differs.

## 2. Contracts

- [x] 2.1 Add an optional `build: string | null` to `DeviceSession` and the device endpoints' 401
  body `{ reason: "signedOut" | "replaced" }`. Test both round-trips, that a session from an older
  host without `build` still decodes, and that a 401 without a body reads as `signedOut`.

## 3. Server

- [x] 3.1 Add migration `0028_device_previous_session` and the renewal rule. Test in
  `deviceSession.test.ts` the design's renewal table including the 60-second window on the real clock
  with a short test value, both 401 bodies, the migration on an existing profile, and in
  `remoteSocket.test.ts` that a socket upgrade with the previous secret after the window is
  refused.
- [x] 3.2 Make the remote listener's static route serve `.br` and `.gz` siblings with `vary` and
  the cache headers of the design, read `build.json` into `DeviceSession.build`, and add
  `worker-src 'self'; manifest-src 'self'` to the remote CSP. Test in `staticAssets.test.ts` each
  encoding, a missing `.br`, each path's cache header, the manifest's content type, files served
  without a device cookie, `/api/*` still `no-store`, both CSP directives, `build` `null` without a
  web build, and that the administrative listener's static responses are unchanged.

## 4. Web

- [ ] 4.1 Add the manifest, the touch icon and the PNG icons rendered from `icon.svg`, the status
  bar and `theme-color` tags, and `theme-color` updates in `appearance.js`. Add the static splash
  to `index.html`. Test in `install.test.tsx` the head tags and the splash.
- [x] 4.2 Add the Vite plugin that writes `.br`, `.gz`, `build.json` with the build id and the
  precache list, and prints compressed sizes. Load `SettingsOverlay`, `AssistantPanel`,
  `FocusReply`, `AddAccountDialog` and `OAuthSignIn` with `React.lazy`. Test the plugin on a
  fixture build, and in `settings.test.tsx` that Settings still opens from a deep link.
- [ ] 4.3 Add `/sw.js` with the design's strategies, cleanup, `skipWaiting`, `clients.claim`, the
  fallback reason per client and the kill-switch variant. Test in `serviceWorker.test.ts` each
  navigation fallback (error, timeout, 502, 503, 403), a 200 passed through, precache hit and miss,
  `/api/*` and `/ws` not intercepted, no non-build response stored, the cached page's CSP header,
  old caches deleted on activate, and the kill switch deleting caches and unregistering.
- [ ] 4.4 Register the worker only in the standalone app on the remote address with a linked
  device and not under Electron. Add the build id check with `registration.update()`, the reload
  on `controllerchange` or "Update ready · Reload" while compose is open, one reload after a failed
  chunk, and unregistering with `caches.delete()` on a 401, sign-out and revocation. Test in
  `homeScreen.test.tsx` each registration case, the update path, the compose banner, the removal
  paths and the revoked-while-offline scenario.
- [ ] 4.5 Add the unreachable launch: the reason from the worker, the remote 4-second
  `detectListener` timeout, the host name and last contact from `kinglet.lastHost`, the address
  advice and the 30-second retry. Test in `homeScreen.test.tsx` the Tailscale off, host asleep and
  slow route scenarios and that the administrative address keeps 10 seconds.
- [ ] 4.6 Add the install hint per browser, Link in this browser instead, the default names and
  the replaced-session text. Test in `install.test.tsx` each hint row with fixture user agents and
  `maxTouchPoints`, the installed app, the iPad with a Mac user agent, and in `linkDevice.test.tsx`
  the `replaced` text.
- [ ] 4.7 Hide the notification bell and switch on iPhone and iPad. Extend
  `notifications.test.tsx` with the Home Screen app scenario and keep the desktop scenarios.

## 5. Documentation and verification

- [ ] 5.1 Document installing Kinglet on iPhone and iPad, linking inside the installed app, that a
  renamed host address needs a new install, and what works without the host in the README. Mark
  phase 5 done in `openspec/ideas/linked-mail-host.md` when all three phase 5 changes are done.
- [ ] 5.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test`, `pnpm test:it` and
  `openspec validate add-home-screen-app --strict`. Record the build's compressed sizes, and the
  first visit and a Home Screen launch with Chrome's throttling at 1.6 Mbps and 300ms round trip.
  On a real iPhone and iPad over the tailnet: add Kinglet to the Home Screen from Safari, link it
  inside the app, kill and reopen it, turn Tailscale off and launch, stop the host's server and
  launch, turn remote access off and launch, update the host while the app is in the background,
  revoke the iPhone while it is offline, and rename the host's tailnet address. On a Mac, add
  Kinglet to the Dock from a linked Safari and force a renewal. Check that desktop browser tabs and
  the desktop app register no worker.
