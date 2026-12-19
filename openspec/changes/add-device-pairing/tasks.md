## 1. Prove the route

- [ ] 1.1 On a test tailnet, forward a scratch loopback listener with `tailscale serve --bg` on
  `:443` and on `:8443`. Record the exact add and `off` commands and the `Host`, `Origin`,
  `X-Forwarded-*` and `Tailscale-*` headers. Check that a WebSocket upgrade passes, that a
  `__Host-` cookie works in Safari, Chrome and an Electron persistent partition, and that the host
  can fetch its own address in the App Store build of Tailscale. Turn on Funnel and check whether
  it reuses the Serve entry and sends `Tailscale-Funnel-Request`. Confirm that forwarding port
  4870 gets 403. Update the design before continuing if any result differs.

## 2. Host

- [x] 2.1 Store `userdata/instance.json` under the profile lock and return the instance from
  `lockProfile`. Pass it into `ServerConfig` from `bin.ts` and `managed.ts`. Test the baseline on
  a pre-existing profile, a restart in every run mode, a changed machine digest, an unreadable
  hardware id, a corrupt file and that the raw hardware id is never written.

## 3. Contracts

- [x] 3.1 Add the device, pairing, permission and remote access schemas and the local-only
  `remoteAccess.*` and `devices.*` RPCs. Test round-trips, that names with `\p{Cc}` or `\p{Cf}`
  characters are rejected, and that no schema carries a session secret or the sign-in key.
- [x] 3.2 Add the exhaustive RPC classification and `DeviceRpcs`. Add a contract test that
  asserts the exact local and assistant sets and fails to compile for an unclassified RPC.

## 4. Server

- [x] 4.1 Record the instance in each device row, in `remote-access.json` and in
  `app-key-instance`. Test that each mismatched item is invalid on its own, that a crash before
  cleanup leaves it invalid, that a copy gets a new sign-in key while the original keeps its own,
  and that pre-existing items adopt the current instance.
- [x] 4.2 Store the remote access setting and hold the port while it is configured. Test the
  address validation including `:8443`, the refusal with a non-loopback `KINGLET_HOST`, 503 while
  off, a taken port that is reported and never moved, removal releasing the port, and the probe.
- [x] 4.3 Add the remote listener with its own router, CSP and the host, origin and Funnel
  middleware. Test every scenario of the exact host and origin requirement, Funnel's 403 and its
  report, and that every administrative path, including MCP, the OAuth callback and
  `/api/session`, answers 404. Test that the sign-in key is refused in every position and that the
  administrative listener refuses a device cookie.
- [x] 4.4 Add the pairing window, requests, matching by code, approval and collection. Test the
  closed window, the 5-minute and 5-wrong-code closes, the 3-pending and 10-in-10-minutes limits,
  `expiresIn`, the device limit checked in the same transaction as the insert, single-use
  collection, collection without the pairing cookie, an uncollected row removed after 60 seconds
  and a restart that drops pending requests.
- [x] 4.5 Add the device session and its renewal. Test that only the digest is stored, that collect
  and renew are `POST` with the exact origin and that no `GET` sets the cookie, the server-side
  90-day idle limit with a still-valid cookie, the tailnet login binding, and last use at most
  once a minute.
- [x] 4.6 Bind sockets to devices in the upgrade handler and add the permission middleware. Test
  that a message carrying another device's cookie in its headers is checked against the socket's
  own device. Race a revoke against an opening socket and check that no call succeeds afterwards.
  Test that a refused assistant call starts no agent and that a refused local call changes nothing.
- [x] 4.7 Close sockets on revoke, sign-out, a permission change and remote access off. Test with
  two connected devices that only the affected one closes within one second.

## 5. Web

- [x] 5.1 Detect the listener from `/api/device`. Add the Link this device screen with the
  closed-window, waiting, approved, denied and expired states, collection and renewal. Open the
  socket without a key on the remote address. Test each app-shell scenario, and that
  `/sign-in#key=` does nothing there. Check that the remote CSP still lets the inline appearance
  script, `data:` images and the sanitized mail frames (which inherit the page's CSP) work, and
  adjust the policy and the design if not.
- [x] 5.2 Add the Remote access block, including the Funnel and moved notices and the add and
  remove commands. Add the Devices block with the Link a device dialog. Test each settings
  scenario and the phone-width layout.
- [x] 5.3 Replace host-only settings with "Managed on <name>" on a paired device, hide the data
  folder and the rename, and hide assistant controls without `assistant`. Test the About,
  Environments and paired-device scenarios.

## 6. Desktop

- [x] 6.1 Add remote mode with `remote-host.json`, the `persist:remote-host` partition, its
  permission handlers and the extended loopback block. Test that no server starts or stops in
  remote mode, each blocked loopback form, reconciliation by environment id, the mismatch stop,
  and Forget signing out through the page with and without the host reachable. Check that the
  `enableCookieEncryption` fuse is set in a packaged build.
- [x] 6.2 Add the first-launch choice and the Kinglet menu entries. Test a Mac without a profile,
  a Mac with one, the disabled entry while Run in Background is on, replacing the saved host, and
  Retry and Use This Mac when the host is unreachable.

## 7. Documentation and verification

- [ ] 7.1 Document remote access with Tailscale Serve, Funnel refusal, pairing, permissions,
  revocation limits and copied profiles in the README, and mark phase 3 done in
  `openspec/ideas/linked-mail-host.md`.
- [ ] 7.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test`, `pnpm test:it` and
  `openspec validate add-device-pairing --strict`. On a test tailnet, pair a second Mac's desktop
  app and a desktop browser to a background host. Read and send mail, try an assistant call with
  and without the permission, and revoke one device while the other stays connected. Check that
  `/mcp`, port 4870 and Funnel requests are refused through the address, and copy the profile to
  another Mac to see the reset.
