## MODIFIED Requirements

### Requirement: About section
The About section SHALL show the app version and, for a local client, the data folder reported by
the server, a way to copy the data folder path, and links to the GitHub repository and the
license. On a paired device it SHALL show the version from the environment description and no
data folder.

#### Scenario: Version and data folder
- **WHEN** the server reports version `0.1.0` and data folder `/Users/jane/.kinglet`
- **THEN** About shows `0.1.0` and `/Users/jane/.kinglet`

#### Scenario: Links
- **WHEN** the user opens About
- **THEN** it links to `https://github.com/fgaens/kinglet` and to the repository's MIT license

#### Scenario: On a paired device
- **WHEN** a paired browser opens About on a host running version `0.1.0`
- **THEN** About shows `0.1.0` and the links, and no data folder

### Requirement: Environments section

The Environments section SHALL show the environment the client is connected to:

- its name, with a way to rename it for a local client
- the run mode: "In this app" for `app`, "Background host" for `background` and "Standalone
  server" for `standalone`
- the version, the operating system and how long the server has been running
- each account with its last pass, its last successful sync and any error
- each agent provider with its availability
- the automation state, with the reason when it is held, and the last successful automatic
  triage since the server started

The section SHALL update live. On a paired device the name SHALL be shown without a way to rename
it.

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

#### Scenario: No rename on a device
- **WHEN** a paired browser opens Environments on `Home Mac`
- **THEN** it shows `Home Mac` without a way to rename it

## ADDED Requirements

### Requirement: Remote access block

For a local client, the Environments section SHALL have a Remote access block with a switch, the
external address and the port. When remote access is on, it SHALL show the Tailscale Serve
command with a copy action, whether the route reaches this host and any reason that remote
access is unavailable. When remote access is configured but off, it SHALL show the command that
removes the forwarding. When the host has refused Funnel traffic, the block SHALL say "Funnel is
on" and that requests from the public internet are refused. After a copied profile reset remote
access, the block SHALL say so once. On a paired device the block SHALL NOT be shown.

#### Scenario: Turn on
- **WHEN** the user switches on remote access and enters
  `https://home-mac.tailnet-example.ts.net`
- **THEN** the block shows the command for port 4871 and the route state

#### Scenario: Route not set up
- **WHEN** remote access is on and the address does not reach this host
- **THEN** the block says the route is not reachable yet and keeps the command visible

#### Scenario: Funnel on
- **WHEN** a request from Tailscale Funnel reached the remote listener
- **THEN** the block says "Funnel is on" and that such requests are refused

#### Scenario: Turned off
- **WHEN** remote access is configured and the user switches it off
- **THEN** the block shows the command that removes the Serve forwarding

#### Scenario: Profile moved
- **WHEN** the host reset remote access because the profile started on another computer
- **THEN** the block says that remote access was turned off and the devices were removed because
  the profile moved

### Requirement: Devices block

For a local client, the Environments section SHALL have a Devices block with **Link a device**.
Link a device SHALL open the pairing window, show how long it stays open and ask for the code
that the new device shows. When the code matches a request, the block SHALL show that request's
device name, browser and operating system, and its tailnet login and source address when known,
with **Use the assistant** off by default and a Confirm action. Closing the dialog SHALL close
the pairing window. The block SHALL list the paired devices with their name, permissions,
pairing time and last use, each with a switch for the assistant and **Revoke**. Revoke SHALL ask
for confirmation and say that it cannot remove what the device already downloaded or showed. On
a paired device the block SHALL show only that device, with its permissions and **Sign out**.

#### Scenario: Link with code
- **WHEN** the user presses Link a device, types the code that `Jane's MacBook Air` shows and
  confirms
- **THEN** `Jane's MacBook Air · Mail · just now` appears in the list

#### Scenario: Wrong code
- **WHEN** the user types a code that matches no request
- **THEN** the dialog says the code does not match and how many attempts remain

#### Scenario: Revoke
- **WHEN** the user presses Revoke on `Jane's MacBook Air` and confirms
- **THEN** the device disappears from the list

#### Scenario: On a paired device
- **WHEN** the user opens Settings → Environments on a paired browser
- **THEN** the Devices block shows only this browser with Sign out, and no Link a device

#### Scenario: Empty
- **WHEN** no device is paired
- **THEN** the block says that no device is linked

### Requirement: Settings on a paired device

On a paired device, settings stored on the host SHALL be replaced by a note "Managed on <host
name>" instead of being shown read-only. Accounts, Assistant and Agent access SHALL show only
that note and the account list. In other sections, each control that changes a host setting
SHALL be replaced by the note. Preferences kept in the browser, such as the desktop notification
switch, the appearance and pane widths, SHALL stay editable and apply only to that device. Mail
actions the device's permissions allow, such as Screener decisions, sender preferences and
removing a watched conversation, SHALL stay available. Without `assistant`, controls that start
an agent SHALL be hidden, with a note that the host can allow the assistant for this device.

#### Scenario: Assistant managed on the host
- **WHEN** a paired Mac opens Settings → Assistant
- **THEN** the section says "Managed on Home Mac" and shows no rules editor

#### Scenario: Local preference
- **WHEN** a paired browser switches the theme to Dark
- **THEN** that browser shows the dark theme and the host's window does not change

#### Scenario: No assistant
- **WHEN** a device without `assistant` opens a message
- **THEN** no control to ask the assistant or draft a reply is offered, and a note says the host
  can allow it
