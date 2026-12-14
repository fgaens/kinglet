## MODIFIED Requirements

### Requirement: Authentication
The MCP endpoint SHALL only accept tool calls carrying a bearer token: either one issued for a
running agent turn, or an access token the user created for their own agents. Turn tokens SHALL be
random, stored only as hashes, bound to one thread, and revoked when the turn ends. Access tokens
SHALL be accepted until the user revokes them. Requests with a browser `Origin` header SHALL be
refused.

#### Scenario: Missing token
- **WHEN** a client calls a tool without a valid token
- **THEN** the call fails with an authentication error and nothing changes

#### Scenario: Access token
- **WHEN** a client calls `list_accounts` with an access token the user created
- **THEN** the call returns the accounts

### Requirement: Approval for changes
In `approval-required` threads every tool that changes mail state or sends mail SHALL create an
approval in the thread describing the action, and SHALL only run after the user approves; a
declined approval SHALL return a tool error saying the user declined. Read-only tools SHALL run
without approval. In `full-access` threads no approval is asked. Calls made with an access token
SHALL never create an approval: they run or are refused by the token's level.

#### Scenario: Archive needs approval
- **WHEN** the agent calls `move_messages` to archive "Invoice 42" in an approval-required thread
- **THEN** the thread shows "Allow: Move messages" naming the message subject, and the message is
  archived only after the user approves

#### Scenario: Access token asks nothing
- **WHEN** an agent with a `triage` access token archives "Invoice 42"
- **THEN** no thread shows an approval
