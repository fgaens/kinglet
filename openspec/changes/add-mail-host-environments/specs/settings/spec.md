## MODIFIED Requirements

### Requirement: Settings overlay
The client SHALL show a Settings overlay over the mail view when the URL hash is
`#/settings/<section>`, with a navigation list of sections on the left and the selected section on
the right. The navigation SHALL show Notifications and Appearance, Agents with Assistant and
Automation, Mail with Senders, Connections with Accounts, External agents and Environments, then About.
On narrow screens the client SHALL provide a section picker.
`#/settings` and unknown sections SHALL show Accounts. Pressing Esc, the close button or the
browser's Back out of Settings SHALL return to the mail view after resolving unsaved changes.

#### Scenario: Deep link
- **WHEN** the client loads with the hash `#/settings/about`
- **THEN** the Settings overlay is open with About selected

#### Scenario: Sender links
- **WHEN** the client loads `#/settings/senders`, `#/settings/destinations` or `#/settings/screener`
- **THEN** Settings opens Senders and the Screener link expands screening controls

#### Scenario: Automation link
- **WHEN** the client loads `#/settings/automation`
- **THEN** Settings opens Automation with automatic triage, drafts and rules

#### Scenario: Notifications link
- **WHEN** the client loads with the hash `#/settings/notifications`
- **THEN** the Settings overlay is open with Notifications selected

#### Scenario: Assistant link
- **WHEN** the client loads with the hash `#/settings/assistant`
- **THEN** the Settings overlay is open with Assistant selected

#### Scenario: External agents link
- **WHEN** the client loads with the hash `#/settings/access`
- **THEN** the Settings overlay is open with External agents selected

#### Scenario: Environments link
- **WHEN** the client loads with the hash `#/settings/environments`
- **THEN** the Settings overlay is open with Environments selected

#### Scenario: Grouped navigation
- **WHEN** the Settings overlay is open on a wide window
- **THEN** the navigation shows Notifications and Appearance first, then the headings Agents, Mail
  and Connections with their sections, then About

#### Scenario: Appearance link
- **WHEN** the client loads with the hash `#/settings/appearance`
- **THEN** the Settings overlay is open with Appearance selected

#### Scenario: Unknown section
- **WHEN** the hash is `#/settings/unknown`
- **THEN** the Settings overlay shows Accounts

#### Scenario: Close with Esc
- **WHEN** the overlay is open and the user presses Esc
- **THEN** the overlay closes, the hash is cleared and the previously selected message is still
  shown

#### Scenario: Phone width
- **WHEN** the window is 390px wide and Settings is open
- **THEN** the overlay fills the window without horizontal scroll

## ADDED Requirements

### Requirement: Environments section

The Environments section SHALL show the environment the client is connected to:

- its name, with a way to rename it
- the run mode: "In this app" for `app`, "Background host" for `background` and "Standalone
  server" for `standalone`
- the version, the operating system and how long the server has been running
- each account with its last pass, its last successful sync and any error
- each agent provider with its availability
- the automation state, with the reason when it is held, and the last successful automatic
  triage since the server started

The section SHALL update live.

#### Scenario: Background host
- **WHEN** the desktop is attached to the background host named `Home Mac`
- **THEN** Environments shows `Home Mac`, "Background host", the version and the uptime

#### Scenario: Rename inline
- **WHEN** the user edits the name to `Office Mac` and presses Enter
- **THEN** the name is saved and shown, and pressing Esc instead restores the previous name

#### Scenario: Rejected name
- **WHEN** the user clears the name and presses Enter
- **THEN** the field shows that a name is required and the stored name is kept

#### Scenario: Held automation
- **WHEN** automation is held because the usage limits pause it
- **THEN** the section shows "Held" with the pause text

#### Scenario: No agent
- **WHEN** automatic triage is on and no agent is available
- **THEN** the section says that no agent is available and links to Settings → Assistant

### Requirement: Environment status in the sidebar

The sidebar footer SHALL show the connected environment's name with a status dot. The dot SHALL
be green for `ok`, amber for `degraded` and red for `attention`. Its accessible label SHALL give
the status in words. Activating it SHALL open `#/settings/environments`. While the client is
connecting, signed out or has lost the connection, the dot SHALL be grey. The label SHALL then
name that state, using the last known name or "Kinglet" if none is known.

#### Scenario: Healthy host
- **WHEN** the environment `Home Mac` reports overall status `ok`
- **THEN** the footer shows `Home Mac` with a green dot labelled "Home Mac, working normally"

#### Scenario: Needs attention
- **WHEN** an account needs a new sign-in
- **THEN** the dot turns red and clicking the name opens Settings → Environments

#### Scenario: Connection lost
- **WHEN** the socket to the server closes
- **THEN** the dot turns grey and the label says `Home Mac` is disconnected

#### Scenario: First load
- **WHEN** the client is still connecting and has never received a name
- **THEN** the footer shows a grey dot labelled "Kinglet, connecting"
