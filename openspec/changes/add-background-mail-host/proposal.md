## Why

Quitting Kinglet on the Mac currently stops mail sync and the agents that triage new mail, run
rules and draft replies. A [linked mail host](../../ideas/linked-mail-host.md) needs to keep doing
that work without a window or connected client, with one server responsible for each profile.

## What Changes

- Add an opt-in **Run in Background** command to the packaged Mac app. Start the host at user
  login and let it keep working after Quit. Keep the current app-owned server as the default.
  Explain subscription use and the absence of desktop alerts when no client is open.
- Reopen Kinglet on the same Mac to attach to the running host and see the results. Switching
  modes keeps the existing data directory, accounts, prompts, agent access and queued work.
- **BREAKING** for concurrent launches against one data directory. A second server must refuse
  that directory even when another port is free. Independent profiles can still run together.
- Show whether the host is starting, running, awaiting macOS approval or unavailable. Keep a
  way to retry or turn it off even if the web UI cannot load. Stop automatic restarts after
  repeated failures.
- In background mode, offer **Restart to Update** so quitting the desktop leaves the host
  running even when a download is ready. App-owned mode keeps install-on-quit.
- Keep the managed listener on loopback. Let the desktop obtain the live sign-in link privately
  without printing it to background service logs.

## Non-goals

- Connecting from another machine, pairing devices, changing network exposure or moving a
  profile between machines. A future remote client will need its own access controls.
- Changing which mail gets processed, delaying the Inbox or notifications, replaying missed
  alerts, mobile push or a mobile client.
- Running before login, preventing sleep, installing a system daemon or managing Linux hosts.

## Capabilities

### New Capabilities

- `mail-host` — an optional per-user background service, its status, recovery and handoff.

### Modified Capabilities

- `server-runtime` — exclusive profile ownership across launch modes and private sign-in for
  the managed host.
- `desktop-app` — attach or start according to mode, quit safely and coordinate app updates
  with the host.

## Impact

- `apps/server` gains a startup guard before migrations and a managed startup path. The current
  mail, agent and rule services run unchanged.
- `apps/desktop` gains a native menu command, a bundled macOS LaunchAgent, local service
  discovery and update handling. A separate universal host executable increases the installed
  size by roughly 293 MiB in the initial experiment. Verify a signed installation before release.
- `packages/contracts` and `apps/web` keep the existing mail RPCs and sign-in flow. The private
  host controls are available only to the local app. No mail schema migration or hosted service
  is needed.
