## Why

The [background host](../add-background-mail-host/proposal.md) now processes mail with no window
open. On reopening, Kinglet cannot say which host it is talking to, how it runs, or what the host
did while nobody was watching. Device pairing in the next phase of the
[linked mail host](../../ideas/linked-mail-host.md) needs a stable identity for each host. That
identity must not depend on its address.

## What Changes

- Give each profile an **environment**: a stable identifier and an editable name. The name
  defaults to the computer's name, such as *Jane's Mac mini*. The identifier is the profile UUID
  that the background host already stores under the profile lock. Moving the profile moves the
  environment with it.
- Report how the server runs: inside the app, as the background host or standalone from a
  terminal. Also report the version, the operating system and the start time.
- Report the host's health in one place, from completed outcomes rather than retries in
  progress. For each account, show its last pass and last successful sync. Show which agents
  are available. Show whether automation is off, working, held or idle. When it is held, give
  the reason: no agent, the usage limit or an agent error. Also show the last successful
  triage.
- Add **Settings → Environments** in the Connections group. It shows the connected environment,
  lets the user rename it and updates live.
- Show the environment name and a health dot in the sidebar footer. It links to the section.

## Non-goals

- Connecting to a host on another machine, saving remote routes, pairing devices or changing
  network exposure. Every RPC stays behind the existing sign-in key on loopback. The phase after
  this adds the remote route and per-device access.
- An unauthenticated discovery endpoint for the identity. Pairing will define the one it needs.
- A history of what happened while the app was closed, an offline mailbox and changes to which
  mail is processed or when it appears.
- Detecting copied profiles. Pairing adds a per-machine instance that rotates on a copy, because
  pairing is the first feature with device sessions to protect. Until then, copies share an
  identity, just as they already share the sign-in key.
- Rule-run progress. Rules only queue work today. Processed-mail delivery will track it.

## Capabilities

### New Capabilities

- `host-environments` — environment identity, name, run mode and health, with live updates.

### Modified Capabilities

- `settings` — the overlay gains an Environments section in the Connections group, and the
  sidebar footer gains the environment status.

## Impact

- `apps/host` keeps the profile UUID that every server mode already creates under the profile
  lock. `apps/server` gains an `Environment` service, three RPCs and a run mode
  passed by the desktop child and the managed entry. Sync, agent discovery, usage and
  automation each expose their existing state. Mail behaviour does not change.
- `packages/contracts` gains the environment schemas and RPCs. `apps/web` gains the section
  and the footer status. `apps/desktop` passes the run mode to the servers it starts.
- One additive migration stores each account's last pass and last successful sync, so neither
  is lost on a retry or a restart. The name has its own file in the data directory. The settings
  file and its RPCs do not change. There is no new dependency or network listener.
