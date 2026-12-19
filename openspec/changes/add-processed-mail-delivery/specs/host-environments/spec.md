## MODIFIED Requirements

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
- **Delivery:** the number of arrivals not yet released, the number released but still being
  processed, the time the last arrival finished processing, which survives restarts, and for the
  last 7 days the number of arrivals, of arrivals that waited, of releases by the deadline, of
  announced arrivals that their own rule run moved afterwards, and the median seconds from storing
  to release of arrivals that waited, or none. Clients SHALL NOT be required to show these
  numbers.

The overall status SHALL be one of the following.

- `attention` when an account needs a new sign-in or lost its mailbox, or when automatic triage
  is on and no agent is available, whether or not mail waits.
- `degraded` when an account's last completed pass failed, or when automation is held by
  `usageLimit` or `agentError`.
- `ok` otherwise, including when there are no accounts.

Delivery SHALL NOT change the overall status. Reading health SHALL NOT start a model turn, a
provider sign-in or a sync.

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

#### Scenario: Mail being sorted
- **WHEN** two arrivals wait for their rule on new mail
- **THEN** delivery reports 2 pending and the overall status is unchanged

#### Scenario: Deadline numbers
- **WHEN** 40 messages arrived this week, 30 waited and the deadline released 3 of them
- **THEN** delivery reports 40 arrivals, 30 waited and 3 by the deadline

#### Scenario: Moved by someone else
- **WHEN** an announced newsletter is archived by the user, not by its rule run
- **THEN** it does not count as moved after its alert

### Requirement: Live environment updates

The server SHALL offer a stream of the description and health. A subscriber SHALL get the current
value first. It SHALL then get a new value within two seconds of a change to the name, an
account, the automation state or the delivery counts. It SHALL get no value when nothing changed.
Agent availability SHALL update when provider discovery refreshes. The server SHALL run discovery
for the stream only while at least one client is subscribed.

#### Scenario: Sync finishes
- **WHEN** a client subscribes and an account finishes a sync
- **THEN** the client receives the new last successful sync within two seconds

#### Scenario: Two windows
- **WHEN** one window renames the environment while a browser tab is also signed in
- **THEN** both show the new name without reloading

#### Scenario: Nobody watching
- **WHEN** the background host runs with no client connected
- **THEN** it does not start agent CLIs to refresh availability for the stream

#### Scenario: Released
- **WHEN** a pending arrival is released
- **THEN** subscribers receive the lower pending count within two seconds
