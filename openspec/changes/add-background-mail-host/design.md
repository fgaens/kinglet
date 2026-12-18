## Context

[Electron boot](../../../apps/desktop/src/main.ts) chooses a port, starts a utility process,
parses its sign-in link and stops the process on Quit. [The server](../../../apps/server/src/main.ts)
already runs mail sync and automation independently of RPC subscribers. The desktop single-instance
check does not cover the standalone CLI. A free port says nothing about who owns a profile.

## Goals / Non-Goals

Separate the server's lifetime from the desktop's lifetime while keeping the existing RPC,
OAuth callback, agent sandbox and data layout. The [proposal](proposal.md) sets the boundaries.
A host in this change is local to one macOS login. Future pairing needs a separate authorization
design before any desktop endpoint becomes reachable from another machine.

## Decisions

### One service and one background profile per user

| Mode | Who starts the server | How a client signs in | On desktop Quit |
| --- | --- | --- | --- |
| App-owned, default | Electron utility process | Existing captured link | Stop the child |
| Managed | Per-user LaunchAgent | Private local handoff | Detach |
| Standalone | User or developer | Existing terminal link | No change |

Keep the desired mode, canonical profile path and profile UUID in a private, atomically written
desktop preference. Generate the UUID once under the profile lock before enrollment. This is
a local identity, never an authorization token. The agent starts from the saved path even if
the terminal environment is absent. Reject a missing or substituted profile before creating any
directories there. If an explicit desktop override differs, show the conflict. To change the
managed profile, turn off background operation, reopen with the intended home and enable it there.

Use the native menu and a recovery dialog so the user can act before the mail UI loads. Keep
service management out of the web RPC group. “Running” describes a ready server. Account sync
and agent availability keep their existing diagnostics.

### Use a dedicated signed executable

Register `app.kinglet.desktop.host` with Electron's
[agentService support](https://www.electronjs.org/docs/latest/api/app#appsetloginitemsettingssettings).
Package the plist in `Contents/Library/LaunchAgents` and point `BundleProgram` at
`Contents/Helpers/kinglet-host`. Offer registration in a Developer ID signed app installed in
Applications on macOS 13 or later. Respect the registration status, including approval needed.
Leave external and legacy services alone.

Launching a windowless copy of the main app risks Finder directing activation to the host.
Instead, use a [Node single executable](https://nodejs.org/api/single-executable-applications.html)
for the managed entry. This avoids a second Electron app identity, UI error dialogs and a
system Node dependency. The app-owned utility process and Electron fuses remain unchanged.

Build from the same server sources and OAuth build inputs with a small managed entry. Use
checksummed, pinned official Node binaries for both Mac architectures, ESM, no snapshot or code
cache, and `execArgvExtension: "none"`. Combine the slices before signing. Include Node's license.
Resolve the user's login-shell PATH before loading agent adapters, use the bundle's web assets
and force loopback. Keep mail and provider secrets out of the plist.

A scratch build using Node 26.8.1 and the existing server bundle produced a 293 MiB universal
executable. The ad-hoc signed arm64 run served HTTP 200 on an empty profile. Its SIGTERM exit
code was 130. The managed entry must map intentional, fully drained shutdown to success.
The experiment did not verify Intel execution, service registration or a signed upgrade.
Measure distribution size and verify packaging before integrating the UI.

### Serialize profile ownership at the server boundary

Across all modes open a dedicated lock database next to `userdata/kinglet.sqlite` and hold a
[SQLite immediate transaction](https://sqlite.org/lang_transaction.html) for the full server
scope. This uses the bundled SQLite runtime and keeps the mail database free for ordinary writes.
A competing writer gets a distinct profile-in-use exit code. Preserve other I/O errors. Never
delete or replace the lock file to break contention. A PID file alone could survive a crash.
A scratch test with a second process confirmed contention through a symlink, concurrent writes
to a separate mail database and successful reacquisition after a forced exit.

Acquire before constructing the HTTP listener, application services, secrets or mail SQL layer.
Release last, after shutdown finalizers. A standalone or app-owned contender fails promptly.
Only the managed entry retries contention during handoff, once per second for up to 30 seconds.
Surface persistent contention without killing the other process or retrying ports. This local
lock cannot protect a copied profile or an older binary which ignores it.

### Attach through a live private channel

Only managed mode needs a control socket. Use `<home>/run/host.sock` with an owner-only
directory. For long paths use a short per-user private runtime directory and a hashed name.
Verify directory ownership and permissions, reject symlinks and remove stale sockets only while
holding the lock. Bind after acquiring ownership and report startup progress before starting
migrations. Never include a key in status, persisted diagnostics or logs.

Prefer the previous loopback port if free. Make the private sign-in link available only after
migrations and HTTP startup succeed. The desktop checks the live profile UUID, protocol,
build and exact loopback origin before using the link in memory. Reject malformed or mismatched
replies. Never send a key to a remembered port to test it. Keep the control connection open.

Preserve a persistent Electron session for preferences such as theme, pane widths and alert
opt-in. Install a request filter before navigation. Block HTTP and WebSocket requests to an
unverified host, including the web client's automatic retries and bearer probe. On channel loss,
revoke access to that origin immediately, invalidate the old attachment and require a fresh
handoff before reconnecting. Preserve existing permission, origin and navigation checks.
Test with a different process reclaiming the previous port and with the old window still open.

### Reconcile observed state on every launch

Serialize mode changes in the desktop. Reconcile desired mode with OS registration and the
live host. The profile lock settles races even if the desktop dies mid-switch. There is no
second persisted handoff protocol.

| Event | Action |
| --- | --- |
| Enable | Confirm restart and subscription use, save the selection and register. Keep the child while approval is pending. Undo the selection on registration refusal. |
| Approved | Drain the child. The agent waits for the profile lock, then starts. Attach after readiness. |
| Disable | Cancel registration, confirm shutdown and clear the selection. Resume the bundled child on the same home. If approval was pending, keep the existing child. |
| Reopen | Check the selected profile and verified channel. If denied externally, offer System Settings or Turn Off. Never silently re-enable a disabled service. |
| Slow start | After 15 seconds without progress, show the last stage and offer continued waiting or recovery. A timeout does not confer ownership. |
| Failure | Show the selected profile, reason and recovery actions. Retry rechecks registration and starts the approved service if stopped. Never attach to a standalone server. |

Use [launchd supervision](https://github.com/apple-oss-distributions/launchd/blob/main/man/launchd.plist.5)
with `KeepAlive.SuccessfulExit=false`, 30-second throttling and a 20-second shutdown budget.
Set the same drain budget for desktop handoffs. Record a private attempt marker before risky
startup work. Clear it after one healthy minute or clean shutdown. After three consecutive
short-lived failures, persist a sanitized reason and time, and exit successfully to stop
relaunches. Check this latch before trying again, including at the next login. Retry resets it.
Treat a held profile separately from a crash. Reuse normal interrupted-rule and catch-up handling.

### Coordinate bundle replacement

The desktop alone owns updates. Disable automatic native staging before the first check in
[the updater](../../../apps/desktop/src/updates.ts). The bundled Mac updater can otherwise pass
the download to the native installer before Quit. In app-owned mode keep install-on-quit.
In managed mode offer **Restart to Update** after download and let ordinary Quit detach.

On acceptance, request a clean stop, verify exit and keep registration and the desired profile.
Defer installation on uncertain shutdown. Use the
[install and relaunch path](https://www.electronjs.org/docs/latest/api/auto-updater#autoupdaterquitandinstall)
to resume the approved service from the installed bundle before opening the window. Recover
the previous service if installation fails. Surface renewed approval and incompatible builds.

## Risks / Trade-offs

- **Session and power** — Sleep, logout and denied access interrupt processing. Desktop alerts
  still require a connected client. A crash can interrupt a provider action before it is recorded.
- **Local access** — Other users can reach loopback for longer. Keep socket authentication, MCP
  grants and OAuth state checks. Processes able to read the user's private files remain trusted.
- **Release** — The extra runtime adds download size and needs security updates. Verify both
  architectures, nested signing, notarization and the update path before distribution.
- **Unsaved work** — Explain restarts and allow cancellation before switching modes. Preserve
  the disconnected window until the user chooses to reconnect.

## Migration Plan

Ship with no service registered for existing users. Stop older processes using the profile
before enabling. No import or mail schema migration is required. To roll back, disable the
service and confirm shutdown before starting an older build. Keep all profile data intact.
