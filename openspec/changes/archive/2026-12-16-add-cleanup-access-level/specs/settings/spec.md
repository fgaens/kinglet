## MODIFIED Requirements

### Requirement: Agent access section
The Agent access section SHALL show the MCP endpoint URL, the access tokens with their name,
level and last use, and a Revoke action per token. It SHALL let the user create a token from a
name and a level (Read only, Triage or Clean up, with one line saying what each allows). After
creating, the section SHALL show the token once, with a copy action and the commands that add
Kinglet to Claude Code and to Codex, and SHALL say the token will not be shown again. When the
endpoint is not available the section SHALL say so instead of showing commands.

#### Scenario: Create
- **WHEN** the user enters "Claude Code", keeps Read only and presses Create token
- **THEN** the section shows the token, a `claude mcp add --transport http kinglet` command with
  the URL and the token, and the list shows "Claude Code · Read only · never used"

#### Scenario: Pick Clean up
- **WHEN** the user picks Clean up
- **THEN** the line says the agent can also move mail to Trash and unsubscribe, and that it never
  sends mail or deletes it for good

#### Scenario: Shown once
- **WHEN** the user presses Done after creating a token
- **THEN** the token is gone from the section and only its name, level and last use remain

#### Scenario: Revoke
- **WHEN** the user presses Revoke on "Claude Code"
- **THEN** the token disappears from the list

#### Scenario: Empty
- **WHEN** no token exists
- **THEN** the section says no agent has access
