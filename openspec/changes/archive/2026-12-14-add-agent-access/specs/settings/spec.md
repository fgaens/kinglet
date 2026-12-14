## MODIFIED Requirements

### Requirement: Settings overlay
The client SHALL show a Settings overlay over the mail view when the URL hash is
`#/settings/<section>`, with a navigation list of sections on the left and the selected section on
the right. The sections SHALL be Accounts, Screener, Destinations, Notifications, Assistant,
Agent access and About, in that order. `#/settings` and unknown sections SHALL show the first section. Pressing Esc, the close
button or the browser's Back SHALL close the overlay and return to the mail view as it was.

#### Scenario: Deep link
- **WHEN** the client loads with the hash `#/settings/about`
- **THEN** the Settings overlay is open with About selected

#### Scenario: Destinations link
- **WHEN** the client loads with the hash `#/settings/destinations`
- **THEN** the Settings overlay is open with Destinations selected

#### Scenario: Notifications link
- **WHEN** the client loads with the hash `#/settings/notifications`
- **THEN** the Settings overlay is open with Notifications selected

#### Scenario: Assistant link
- **WHEN** the client loads with the hash `#/settings/assistant`
- **THEN** the Settings overlay is open with Assistant selected

#### Scenario: Agent access link
- **WHEN** the client loads with the hash `#/settings/access`
- **THEN** the Settings overlay is open with Agent access selected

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

### Requirement: Agent access section
The Agent access section SHALL show the MCP endpoint URL, the access tokens with their name,
level and last use, and a Revoke action per token. It SHALL let the user create a token from a
name and a level (Read only or Triage, with one line saying what each allows). After creating, the
section SHALL show the token once, with a copy action and the commands that add Kinglet to Claude
Code and to Codex, and SHALL say the token will not be shown again. When the endpoint is not
available the section SHALL say so instead of showing commands.

#### Scenario: Create
- **WHEN** the user enters "Claude Code", keeps Read only and presses Create token
- **THEN** the section shows the token, a `claude mcp add --transport http kinglet` command with
  the URL and the token, and the list shows "Claude Code · Read only · never used"

#### Scenario: Shown once
- **WHEN** the user presses Done after creating a token
- **THEN** the token is gone from the section and only its name, level and last use remain

#### Scenario: Revoke
- **WHEN** the user presses Revoke on "Claude Code"
- **THEN** the token disappears from the list

#### Scenario: Empty
- **WHEN** no token exists
- **THEN** the section says no agent has access
