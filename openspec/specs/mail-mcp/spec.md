# mail-mcp Specification

## Purpose
Exposes the user's mail to agents as MCP tools, authenticated per agent session and gated by user
approval for anything that changes or sends mail.

## Requirements

### Requirement: Mail tools
The system SHALL expose to agents, over MCP, tools to list accounts, list folders with unread
counts, search messages by text, folder, account and unread state, read a message's headers and
plain-text body, change read and flagged state, move messages by folder role or folder, delete
messages, and send a new message or a reply. Tools SHALL report failures as tool errors with the
same messages the user sees in the client.

#### Scenario: Search then read
- **WHEN** the agent searches for "invoice" and reads the first result
- **THEN** it receives matching messages with ids, senders, subjects and dates, and then the full
  text of the chosen message

#### Scenario: Reading does not mark read
- **WHEN** the agent reads an unread message
- **THEN** the message stays unread for the user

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

### Requirement: Provider registration
Each agent turn SHALL be started with Kinglet's MCP server configured under the name `kinglet`, so both
Claude and Codex can call its tools; Claude SHALL be allowed to call them without its own
permission prompt because Kinglet asks itself.

#### Scenario: Claude sees the tools
- **WHEN** a Claude turn starts
- **THEN** its MCP configuration contains `kinglet` with the turn's URL and bearer token, and its
  allowed tools include `mcp__kinglet__*`

### Requirement: Ask the user
The MCP server SHALL offer an `ask_user` tool that asks the user one to four multiple-choice
questions, each with a header of at most 12 characters and two to four options, and returns the
answers. It SHALL not need an approval.

#### Scenario: Answered
- **WHEN** an agent calls `ask_user` with one question and the user answers "Casual"
- **THEN** the tool returns `{ answers: [{ question, answer: "Casual" }] }`

#### Scenario: Skipped
- **WHEN** the user skips
- **THEN** the tool fails with "The user skipped the question"

### Requirement: Screener tools
The MCP server SHALL offer `list_pending_senders`, which lists pending senders with address, name,
message count, subjects and suggestion, and `screen_sender`, which allows or denies one sender after
the user approves it. Both SHALL fail with a message while the Screener is off.

#### Scenario: Screen with approval
- **WHEN** the agent calls `screen_sender` with `sales@example.org` and `deny` and the user approves
- **THEN** the sender is denied

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** the decision does not change and the tool reports that the user declined

### Requirement: Sender tools
The MCP server SHALL offer `list_senders`, which lists senders with address, name, destination,
screening decision and message count, filtered by destination or a search text, and
`set_sender_destination`, which moves one sender to the Imbox, The Feed or Paper Trail after the user
approves it. Both SHALL work whether the Screener is on or off.

#### Scenario: Move with approval
- **WHEN** the agent calls `set_sender_destination` with `news@example.org` and `feed` and the user
  approves
- **THEN** the sender's mail is listed in The Feed

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** the destination does not change and the tool reports that the user declined

#### Scenario: List by destination
- **WHEN** the agent calls `list_senders` with destination `feed`
- **THEN** it receives only senders in The Feed

### Requirement: Reply Later tools
The MCP server SHALL offer `list_reply_later`, which lists the Reply later pile with entry id,
account, subject, sender, added time, the message id to reply to, snooze time and draft state;
`add_to_reply_later`, which adds the conversation of a message after the user approves it; and
`remove_from_reply_later`, which removes an entry after the user approves it.

#### Scenario: Add with approval
- **WHEN** the agent calls `add_to_reply_later` with the id of "Lunch on Thursday?" and the user
  approves "Add to Reply later"
- **THEN** the conversation is in the pile

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** the pile does not change and the tool reports that the user declined

#### Scenario: List
- **WHEN** the agent calls `list_reply_later`
- **THEN** it receives the entries without an approval

### Requirement: Sender notification tool
The MCP server SHALL offer `set_sender_notifications`, which sets one sender's notification
preference to `default`, `always` or `never` after the user approves it, and `list_senders` SHALL
report each sender's preference.

#### Scenario: Set with approval
- **WHEN** the agent calls `set_sender_notifications` with `jane@example.com` and `always` and the
  user approves
- **THEN** the sender's preference is `always`

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** the preference does not change and the tool reports that the user declined
