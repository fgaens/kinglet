## Why

The [background host](../add-background-mail-host/proposal.md) keeps a profile running and
[host environments](../add-mail-host-environments/proposal.md) give it a stable identity and a
health summary. Kinglet is still reachable only from the Mac it runs on. The next phase of the
[linked mail host](../../ideas/linked-mail-host.md) lets the user read and handle that mail from
a second Mac or a desktop browser, without copying mail credentials or forwarding the
administrative port.

## What Changes

- Add **Remote access** to Settings → Environments on the host. Once configured, the server holds
  a second loopback port, 4871 by default, for one external HTTPS address such as
  `https://home-mac.tailnet-example.ts.net` or the same name on `:8443`. Tailscale Serve is the
  supported pilot route. Kinglet shows the command to add or remove the forwarding and checks the
  route. It never changes the network itself, and it refuses Funnel traffic.
- The remote listener has its own routes: the web client, a route probe, pairing, device-session
  endpoints and an allowlisted RPC socket. It requires the exact external host and origin and a
  strict content security policy. It never accepts the sign-in key. The administrative listener,
  the OAuth callback and the agent MCP endpoint stay on the existing port and never accept a
  device session.
- **Link a device.** On the host, the user opens **Link a device**, which accepts requests for 5
  minutes. The new browser or Mac requests access and shows a 6-digit code. The user types that
  code on the host, checks the device name, browser, tailnet login and source address, and
  confirms. The device then collects its own session in a secure, HttpOnly cookie. The host
  stores only a digest and enforces a 90-day idle limit.
- **Device permissions.** Approval grants `mail`: read, organize, compose, send, Reply Later,
  Screener and senders. The host can also grant `assistant`, which allows agent conversations,
  drafts and rule runs on the host's subscription. It is off by default. Host settings, rules,
  accounts, sign-in, agent access, remote access, device approval, the environment name and the
  data folder stay local.
- **Devices list** in Settings → Environments, local only. It shows each device's name,
  permissions, pairing time and last use, and offers **Revoke** and the assistant switch. Both
  close that device's sockets at once. A device can also sign itself out.
- **Copy detection.** The host keeps a per-machine instance next to the profile identity. Each
  device, the remote access setting and the sign-in key record their instance. On another
  machine the instance changes, which makes all three invalid there: devices stop working, remote
  access is unconfigured and the sign-in key is replaced. The environment identifier stays the
  same.
- **Connect to an existing host** in the desktop app. On a Mac without a local profile, the first
  launch asks whether to set up Kinglet here or connect to a host. The Kinglet menu switches
  between one saved host and this Mac. A remote host starts no local server, uses its own cookie
  storage and is checked against its environment identifier.

## Non-goals

- The mobile web client, a Home Screen install, a QR code and web push. Phones can open the
  address in a browser, but phase 5 builds the mobile client and a read-only permission.
- Remote editing of host settings and rules. A later change adds an automation permission with
  settings revision checks. Account setup, OAuth sign-in, agent access tokens, remote access and
  device approval stay local throughout the pilot.
- Running `tailscale` or changing network configuration from Kinglet, Funnel or any other public
  route, and Kinglet Connect.
- Unauthenticated discovery of a host's identity or name.
- More than one saved remote host, read-only views of host settings, processed-mail delivery, an
  offline mailbox and approving a device from another paired device.
- Erasing what a lost device already downloaded or displayed. Revocation stops further access.

## Capabilities

### New Capabilities

- `remote-access` — the remote listener, its route, host and origin enforcement, socket binding,
  the allowlisted surface and the local-only boundary.
- `device-pairing` — the pairing window, requests, approval, collection, device sessions,
  permissions, revocation and copy detection.

### Modified Capabilities

- `server-runtime` — the local-only listener rules name the second listener, and the sign-in key
  is replaced on a copied profile.
- `app-shell` — the sign-in screen offers **Link this device** on the remote address.
- `desktop-app` — connect to an existing host and keep one saved host.
- `settings` — About shows the data folder only locally, Environments renames only locally, and
  it gains the Remote access and Devices blocks and "Managed on" notes for paired devices.
- `host-environments` — only a local client renames the environment. This capability comes from
  the unarchived `add-mail-host-environments` change.

## Impact

- `apps/host` stores the instance and machine digest under the profile lock.
- `apps/server` gains the remote listener with its own router, a device registry with one
  additive migration, pairing endpoints, socket binding at upgrade and a permission middleware.
  `remote-access.json` holds the setting, and the sign-in key gains an instance record. Mail,
  agents and the MCP endpoint do not change.
- `packages/contracts` gains device, pairing and remote-access schemas, local-only RPCs and an
  exhaustive RPC classification.
- `apps/web` gains the link screen, the Remote access and Devices blocks, the Link a device dialog
  and permission-aware Settings and assistant controls.
- `apps/desktop` gains remote mode, one saved host in its own session partition, an extended
  loopback block and a first-launch choice. The cookie-encryption fuse is already on.
- No new dependency. Tailscale is an optional, user-installed route.
