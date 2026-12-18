## Purpose

Gives each Kinglet profile a stable environment identity and name, and lets a signed-in client
see how its host runs and whether sync, agents and automation are working.

## ADDED Requirements

### Requirement: Environment identity

The environment identifier SHALL be the profile identity that the server creates under the
profile lock before it serves the profile. It SHALL stay the same across restarts, run modes,
port changes and copies or moves of the data directory. It SHALL NOT be derived from an address,
a host name or a credential, and it SHALL NOT grant access to anything. If the stored identity is
not a valid UUID, the server SHALL refuse to start with an error that names the file. It SHALL
leave that file untouched.

#### Scenario: Restart in another mode
- **WHEN** the profile ran inside the app, and the same profile now starts as the background
  host on another port
- **THEN** both report the same environment identifier

#### Scenario: Profile moved
- **WHEN** the data directory is copied to another Mac while no server runs, and a server
  starts there
- **THEN** it reports the identifier from the copied directory

#### Scenario: Damaged identifier
- **WHEN** the stored identity is not a UUID
- **THEN** the server exits with an error that names the file and leaves it untouched

### Requirement: Environment name

Each environment SHALL have a name of 1 to 64 characters, stored in the data directory apart from
the server settings. With no name stored, or if the stored name cannot be read, the server SHALL
report the computer's user-facing name. If that name is not available within two seconds, it
SHALL report the host name without a `.local` suffix. A signed-in client SHALL be able to rename
the environment, and the rename SHALL be the only way to change the name. The server SHALL trim
the name. It SHALL reject a name that is empty, longer than 64 characters or contains control
characters. Clearing the name SHALL restore the default. A failed write SHALL keep the previous
name and report an error. The name is visible to every client that can sign in to the host.

#### Scenario: Default name
- **WHEN** the computer is called `Jane's Mac mini` and no name is stored
- **THEN** the environment is reported as `Jane's Mac mini`

#### Scenario: Rename
- **WHEN** the user renames the environment to `  Home Mac `
- **THEN** it is stored and reported as `Home Mac` and every connected client sees the new name

#### Scenario: Invalid name
- **WHEN** a client submits an empty name or one of 65 characters
- **THEN** the server rejects it and keeps the previous name

#### Scenario: Unreadable name file
- **WHEN** the stored name file is corrupt
- **THEN** the server reports the default name and starts normally

#### Scenario: Computer name unavailable
- **WHEN** the computer name cannot be read within two seconds and the host name is
  `janes-mini.local`
- **THEN** the environment is reported as `janes-mini`

### Requirement: Environment description

A signed-in client SHALL be able to read the environment description. It SHALL contain the
identifier, the name, the server version, the run mode, the operating system, the CPU
architecture and the server start time. The run mode SHALL be `app` inside the desktop app,
`background` as the managed host and `standalone` otherwise. The process that starts the server
SHALL set the run mode, and agent processes SHALL NOT inherit it. An unknown value SHALL count as
`standalone`. The description SHALL NOT include the data directory, the sign-in key, account
credentials, the port or any network address.

#### Scenario: Inside the app
- **WHEN** the desktop app starts its own server
- **THEN** the description reports run mode `app`

#### Scenario: Background host
- **WHEN** the desktop is attached to the background host
- **THEN** the description reports run mode `background` with the host's start time, which stays
  the same after the desktop quits and reopens

#### Scenario: From a terminal
- **WHEN** a developer runs `pnpm start`
- **THEN** the description reports run mode `standalone`

#### Scenario: No secrets
- **WHEN** a client reads the description
- **THEN** it contains no sign-in key, path, port, address or account credential

### Requirement: Environment health

A signed-in client SHALL be able to read the environment's health:

- **Accounts:** the result of each account's last completed sync pass. This is either `ok` with
  its time, or an error with its message and time, marked when only a new sign-in or a removed
  mailbox can fix it. Each account also reports its last successful sync, which survives
  restarts and errors. A retry in progress SHALL NOT clear the last error.
- **Agents:** each provider's availability, as provider discovery reports it.
- **Automation:** one of the following states.
  - `off` when automatic triage is turned off.
  - `working` while a check for new mail runs a triage turn.
  - `held` when new mail waits. The reason is one of `noAgent`, `usageLimit` (with the pause
    text) or `agentError`. When accounts disagree, the most serious reason SHALL win.
  - `idle` otherwise.
  Automation also reports the end time of the last triage turn that succeeded since the server
  started.

The overall status SHALL be one of the following.

- `attention` when an account needs a new sign-in or lost its mailbox, or when automatic triage
  is on and no agent is available, whether or not mail waits.
- `degraded` when an account's last completed pass failed, or when automation is held by
  `usageLimit` or `agentError`.
- `ok` otherwise, including when there are no accounts.

Reading health SHALL NOT start a model turn, a provider sign-in or a sync.

#### Scenario: Everything working
- **WHEN** both accounts completed their last pass, Claude is available and no new mail waits
- **THEN** health reports both accounts with their last successful sync, Claude available,
  automation `idle` and overall status `ok`

#### Scenario: Usage limit reached
- **WHEN** new mail arrives while the usage limits pause automatic triage
- **THEN** automation is `held` with reason `usageLimit` and the pause text, and the overall
  status is `degraded`

#### Scenario: No agent
- **WHEN** automatic triage is on and neither Claude nor Codex is available
- **THEN** the overall status is `attention`, even before new mail arrives

#### Scenario: Two accounts disagree
- **WHEN** one account's new mail waits for the usage limit and the other account has nothing
  new
- **THEN** automation stays `held` with reason `usageLimit`

#### Scenario: Retry after an error
- **WHEN** an account's last pass failed and a retry is in progress
- **THEN** the account still reports the error and the overall status stays `degraded` until a
  pass completes

#### Scenario: Revoked sign-in
- **WHEN** an OAuth account's refresh token is revoked
- **THEN** that account reports that it needs a new sign-in and the overall status is
  `attention`

#### Scenario: Triage turned off
- **WHEN** automatic triage is turned off in Settings
- **THEN** automation is `off` and that alone does not lower the overall status

#### Scenario: No accounts
- **WHEN** the profile has no accounts and an agent is available
- **THEN** the overall status is `ok`

### Requirement: Live environment updates

The server SHALL offer a stream of the description and health. A subscriber SHALL get the current
value first. It SHALL then get a new value within two seconds of a change to the name, an
account, or the automation state. It SHALL get no value when nothing changed. Agent availability
SHALL update when provider discovery refreshes. The server SHALL run discovery for the stream
only while at least one client is subscribed.

#### Scenario: Sync finishes
- **WHEN** a client subscribes and an account finishes a sync
- **THEN** the client receives the new last successful sync within two seconds

#### Scenario: Two windows
- **WHEN** one window renames the environment while a browser tab is also signed in
- **THEN** both show the new name without reloading

#### Scenario: Nobody watching
- **WHEN** the background host runs with no client connected
- **THEN** it does not start agent CLIs to refresh availability for the stream
