# agent-access Specification

## Purpose
Defines the access tokens that let the user's own agents (Claude Code, Codex) use the mail tools
from outside Kinglet: how tokens are created, stored and revoked, and what each level may do.

## Requirements

### Requirement: Access tokens
The server SHALL let the user create access tokens for their own agents, each with a name of 1 to
60 characters and a level `read` or `triage`. Creating a token SHALL return its value once; the
server SHALL store only a hash of it. `agentAccess.list` SHALL return the MCP endpoint URL and the
tokens with id, name, level, creation time and last use, never their values. At most 20 tokens
SHALL exist.

#### Scenario: Create
- **WHEN** the user creates a token named "Claude Code" with level `read`
- **THEN** the call returns a value starting with `kinglet_` and the list shows "Claude Code" with
  level `read` and no last use

#### Scenario: Value is not kept
- **WHEN** the token was created
- **THEN** neither `agentAccess.list` nor the database holds its value

#### Scenario: Limit
- **WHEN** 20 tokens exist and the user creates another
- **THEN** the call fails and says to revoke one first

### Requirement: Revoke
The user SHALL be able to revoke a token. A revoked token SHALL be refused from the next request
on.

#### Scenario: Revoked
- **WHEN** the user revokes "Claude Code" and that agent calls a tool
- **THEN** the call fails with an authentication error

### Requirement: Last use
The server SHALL record when a token was last used, at most once a minute per token.

#### Scenario: Used
- **WHEN** an agent lists the accounts with the token
- **THEN** the list shows a last use for that token

### Requirement: Token levels
A `read` token SHALL only run the tools that read: accounts, folders, search, read message,
pending senders, senders and the Reply Later list. A `triage` token SHALL also, without an
approval, mark and flag messages, move them to any folder except Trash, screen senders, set a
sender's destination and notifications, and add to and remove from Reply Later. No access token
SHALL delete messages, move them to Trash, send mail or ask the user a question. A refused call
SHALL return a tool error that says why and SHALL change nothing.

#### Scenario: Read level reads
- **WHEN** an agent with a `read` token searches for "invoice" and reads the first result
- **THEN** it gets the message and the message stays unread

#### Scenario: Read level cannot organise
- **WHEN** an agent with a `read` token archives a message
- **THEN** the tool reports that the token is read-only and the message stays in the inbox

#### Scenario: Triage level organises
- **WHEN** an agent with a `triage` token archives "Invoice 42"
- **THEN** the message is archived without an approval in Kinglet

#### Scenario: No Trash
- **WHEN** an agent with a `triage` token moves a message to Trash or deletes it
- **THEN** the tool reports that external agents cannot delete mail and the message stays

#### Scenario: No sending
- **WHEN** an agent with a `triage` token calls `send_email`
- **THEN** the tool reports that external agents cannot send mail and nothing is sent
