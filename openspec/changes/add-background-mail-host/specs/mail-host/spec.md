## Purpose

Keeps one user's Kinglet mail and automation running on a Mac between desktop sessions and
lets the user see and change who runs their profile.

## ADDED Requirements

### Requirement: Background operation

The packaged Mac app SHALL offer **Kinglet → Run in Background** on supported installations.
It SHALL default to off. Enabling it SHALL explain that agents can use the user's subscription
after Quit and at subsequent logins while the Mac is awake. It SHALL explain that without
a connected client there are no desktop alerts, including no replay on reopening. The host
SHALL run as that user, listen only on `127.0.0.1` and, once approved and enabled, start at
login without opening the mail UI. It SHALL use the chosen profile and the user's login-shell
PATH.

#### Scenario: New installation
- **WHEN** the user launches the app for the first time
- **THEN** no background service is registered and the app owns the server

#### Scenario: Unsupported installation
- **WHEN** the app lacks a Developer ID signature, runs outside Applications or the OS lacks
  support for background service registration
- **THEN** the app explains why background operation is unavailable and continues in app-owned
  mode for a free profile

#### Scenario: Login without opening the app
- **WHEN** the user logs in with background operation enabled and approved
- **THEN** the host starts syncing the selected profile without opening a Kinglet window

#### Scenario: Agent installed outside the system path
- **WHEN** the host starts at login and an authenticated agent is installed on the user's
  login-shell PATH
- **THEN** Kinglet can discover and use that agent without a terminal or desktop client

#### Scenario: External address configured
- **WHEN** a managed host starts with a non-loopback `KINGLET_HOST` in its environment
- **THEN** it still listens only on `127.0.0.1`

### Requirement: Mail without connected clients

Without a connected client the host SHALL keep syncing accounts and running the same enabled
automation with the same prompts, rule permissions, usage limits and recovery behaviour as when
a client is present. Opening another client SHALL NOT start another automation worker or replay
completed work.

#### Scenario: A rule and a reply while the app is closed
- **WHEN** automatic triage and drafting are enabled, no client is connected, a newsletter
  matches an archive rule and a separate question is labelled for reply without a rule
- **THEN** the newsletter is archived, the question has a draft in Reply Later and reopening
  the app shows the results without a second run or sending the draft

#### Scenario: Usage paused
- **WHEN** the usage guard pauses automatic triage while the app is closed
- **THEN** sync continues and the host rechecks held mail under the existing automation policy
  without waiting for the app to reopen

#### Scenario: Recovery after interruption
- **WHEN** the host restarts after interruption during a rule run
- **THEN** the existing interrupted-run and catch-up policies apply without a client and a
  run explicitly stopped by the user stays stopped

### Requirement: Switching modes

Kinglet SHALL keep one background profile per macOS user and remember its resolved data directory
across login. It SHALL preserve accounts, settings, secrets, mail, queues and history in place.
Before replacing a running owner it SHALL explain the restart, allow cancellation and wait for
the owner to exit. Disabling background operation SHALL remove login startup and restore the
app-owned server when the desktop is open. An unsuccessful transition SHALL report the actual
state and offer recovery without starting a competing server.

#### Scenario: Enable on a running desktop
- **WHEN** the user confirms the restart and macOS approves background operation
- **THEN** the app-owned server exits before the host starts processing and the desktop
  reconnects to the same accounts, rules and history without asking for credentials

#### Scenario: Enable for a custom profile
- **WHEN** the user enables background operation with a custom `KINGLET_HOME` and later logs
  in without that environment variable
- **THEN** the host uses the original directory and the desktop attaches to that profile

#### Scenario: Managed profile missing or replaced
- **WHEN** the saved path is missing or contains a different profile identity
- **THEN** the host reports the mismatch without creating a new profile or processing mail there

#### Scenario: Different explicit profile
- **WHEN** the desktop launches with an explicit data directory different from the managed one
- **THEN** it identifies the mismatch and neither switches the managed profile nor signs the user
  into the other profile automatically

#### Scenario: Cancel
- **WHEN** the user cancels the proposed restart
- **THEN** the current server and login behaviour remain unchanged

#### Scenario: Turn off
- **WHEN** the user disables background operation while attached
- **THEN** the host stops, the app resumes with the same data, Quit stops that server and the
  next login starts no host

#### Scenario: Stop cannot be confirmed
- **WHEN** the previous owner does not exit during a mode change
- **THEN** Kinglet reports the incomplete switch and does not launch a replacement

### Requirement: Status and recovery

The native Kinglet menu SHALL distinguish app-owned operation, starting, approval needed, running
and unavailable. It SHALL show the selected profile and offer recovery without requiring the mail
window. Running SHALL require a responsive host for that profile. Registration alone SHALL NOT
count as running. Unexpected exits SHALL trigger throttled restarts until three consecutive
short-lived failures, after which the host SHALL remain stopped until explicit retry.

#### Scenario: Approval pending
- **WHEN** macOS requires approval to run the service
- **THEN** the menu explains where to approve it, the existing app-owned server continues and
  the host is not reported as running

#### Scenario: Cancel a pending registration
- **WHEN** the user turns off background operation before granting approval
- **THEN** Kinglet cancels the registration and keeps the existing app-owned server running

#### Scenario: Slow startup
- **WHEN** a large migration is still running after 15 seconds
- **THEN** Kinglet identifies the startup stage and withholds sign-in until the host is ready

#### Scenario: Repeated failure
- **WHEN** three consecutive starts fail before completing one minute of healthy operation
- **THEN** no further mail startup is attempted until Retry and the desktop shows the failure
  time and a sanitized reason

#### Scenario: Unavailable at launch
- **WHEN** the selected host fails to become ready within the startup timeout
- **THEN** a native dialog offers Retry, Turn Off and Quit without opening a second server or requiring RPC

#### Scenario: Service disabled outside Kinglet
- **WHEN** macOS no longer permits the selected service to run
- **THEN** Kinglet reports that state and does not silently re-enable it

#### Scenario: Host crashes while the UI is closed
- **WHEN** the managed process crashes once and its profile is free
- **THEN** the service restarts without a desktop launch and resumes mail processing
