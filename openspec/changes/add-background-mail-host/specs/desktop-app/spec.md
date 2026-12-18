## MODIFIED Requirements

### Requirement: Bundled server lifecycle
In app-owned mode the desktop app SHALL start the bundled Kinglet server on `127.0.0.1` with
a free port when it launches, open its window once the server answers, and stop the server
when it quits. It SHALL use `$KINGLET_HOME` when set and the server's default `~/.kinglet`
otherwise. In background mode it SHALL attach to the ready host for the selected profile and
leave it running on ordinary Quit. It SHALL verify the live host and profile before using its
address. In both modes it SHALL open the window with the server's sign-in link and leave that
link out of the server output it shows or writes.

#### Scenario: Launch
- **WHEN** the user opens Kinglet.app in app-owned mode
- **THEN** a server process listens on a free `127.0.0.1` port and the window shows the mail UI
  without asking the user to sign in

#### Scenario: Quit
- **WHEN** the user quits the app in app-owned mode
- **THEN** its server process exits and no server remains for that profile

#### Scenario: Port in use
- **WHEN** another process listens on the port the app used last time and the profile is free
- **THEN** the app starts its own server on a different free port in app-owned mode

#### Scenario: Server error
- **WHEN** the server stops unexpectedly and the app shows its recent output
- **THEN** the output does not contain the sign-in key

#### Scenario: Profile already owned
- **WHEN** a standalone server already owns the requested profile
- **THEN** the desktop identifies the conflict and offers retry after stopping the other server
  without attaching to it, killing it or trying a different port

#### Scenario: Reopen after Quit
- **WHEN** the user quits and relaunches the desktop while the managed host is running
- **THEN** the mail UI opens signed in to the same server with the same start time

#### Scenario: User preferences after reconnect
- **WHEN** the user reconnects to the managed host at the same origin
- **THEN** the chosen theme, pane widths and desktop notification preference are retained

#### Scenario: Stale address
- **WHEN** a different service has taken the host's previous port
- **THEN** the desktop sends no credentials to that service and uses only the verified current
  host or shows recovery options

#### Scenario: Incompatible host
- **WHEN** a desktop update encounters a running host with an incompatible build or protocol
- **THEN** the desktop reports the mismatch and offers a coordinated restart before opening
  a mail window

#### Scenario: Host lost while attached
- **WHEN** the attached host stops unexpectedly
- **THEN** the desktop reports disconnection and offers to reconnect to a verified replacement
  without launching its own server

### Requirement: Auto-update
A packaged, signed app SHALL check GitHub Releases for a newer version on launch and periodically,
and download updates in the background. In app-owned mode it SHALL install on quit. In background
mode ordinary Quit SHALL leave the host running. The app SHALL offer **Restart to Update**,
confirm that the managed host has stopped before replacing the bundle and resume the selected
service from the new build on relaunch. It SHALL respect any renewed macOS approval requirement.

#### Scenario: New release
- **WHEN** a newer published release exists in app-owned mode
- **THEN** the update downloads and applies the next time the app quits

#### Scenario: Quit with an update waiting
- **WHEN** the user quits the desktop with a downloaded update in background mode
- **THEN** the same host continues running and the bundle stays in place

#### Scenario: Install with background operation enabled
- **WHEN** the user chooses Restart to Update and the managed host stops successfully
- **THEN** the update installs and the relaunched desktop reconnects to one approved host
  for the same profile or shows the approval step

#### Scenario: Update blocked
- **WHEN** Kinglet cannot confirm that the managed host stopped for an update
- **THEN** the existing bundle stays in place and the app reports that installation was deferred

#### Scenario: Installation fails
- **WHEN** the host stopped for an update and the updater reports a failure before replacement
- **THEN** Kinglet reports the failure and attempts to resume the approved host from the
  existing build
