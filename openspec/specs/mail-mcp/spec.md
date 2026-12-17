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
without approval. In `full-access` threads no approval is asked. Calls made with an access token or
by a rule run SHALL never create an approval: they run or are refused by the level of the token or
the rule.

#### Scenario: Archive needs approval
- **WHEN** the agent calls `move_messages` to archive "Invoice 42" in an approval-required thread
- **THEN** the thread shows "Allow: Move messages" naming the message subject, and the message is
  archived only after the user approves

#### Scenario: Access token asks nothing
- **WHEN** an agent with a `triage` access token archives "Invoice 42"
- **THEN** no thread shows an approval

#### Scenario: Rule run asks nothing
- **WHEN** a run of a `triage` rule archives a message of its run
- **THEN** the message is archived and the rule's conversation shows no approval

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
`set_sender_destination`, which moves one sender to the Inbox, The Feed or Paper Trail after the user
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

### Requirement: Reminder when the agent sends
`send_email` SHALL accept an optional `followUpDays` from 1 to 30 and SHALL then track the sent
message like a reminder set in the compose dialog. Its approval SHALL state the reminder. A value
outside the range SHALL fail the call before an approval is asked.

#### Scenario: Send with a reminder
- **WHEN** the agent sends a request to `privacy@example.com` with `followUpDays` 14 in an
  approval-required conversation
- **THEN** the approval says the user is reminded in 14 days without a reply, and after approval
  Waiting lists the message

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** nothing is sent and nothing is tracked

#### Scenario: Out of range
- **WHEN** the agent passes `followUpDays` 45
- **THEN** the tool fails, no approval is shown and nothing is sent

### Requirement: Waiting tools
The MCP server SHALL offer `list_waiting`, which lists the waiting mail with entry id, account,
subject, recipients, sent time, reminder time, whether it is due and, when stored locally, the id of
the sent message; `add_to_waiting`, which adds a sent message with a number of days and returns the
entry id and the date of the newest reply already received, if any; and `remove_from_waiting`, which
removes an entry by its id. The two that change Waiting SHALL ask an approval in approval-required
conversations and SHALL need the `triage` level with an access token.

#### Scenario: What is still open
- **WHEN** the agent calls `list_waiting` while one request is overdue and one is not
- **THEN** it gets both, with only the first marked as due

#### Scenario: Already answered
- **WHEN** the agent adds a request that was answered on 12 December
- **THEN** the tool returns 12 December, so the agent can read that reply and decide

#### Scenario: Answer without a reference
- **WHEN** a company confirms a request in a new mail that does not refer to it and the agent calls
  `remove_from_waiting` with that request's entry id
- **THEN** after approval the request is no longer in Waiting

#### Scenario: Read-only token
- **WHEN** an agent with a `read` token calls `add_to_waiting`
- **THEN** the tool reports that the token is read-only and nothing is tracked

### Requirement: Search a folder that is not synced
When `search_messages` names a folder that Kinglet does not sync yet, the server SHALL start
syncing it and wait for its first sync, including the text of its newest 50 messages, before it
searches. When that takes longer than 30 seconds or fails, the tool SHALL fail and say so instead of
returning an empty list. A folder that does not exist, or that belongs to another account than the
one named, SHALL fail the call without syncing anything.

#### Scenario: Sent was never opened
- **WHEN** the agent searches the Sent folder for "GDPR" and the user never opened that folder
- **THEN** the folder is synced and the tool returns the matching sent messages

#### Scenario: Server unreachable
- **WHEN** the mail server cannot be reached
- **THEN** the tool fails and says the folder could not be synced

#### Scenario: Word in the text
- **WHEN** the agent searches the never-opened Sent folder for "GDPR" and only the text of a sent
  request mentions it
- **THEN** the tool returns that request

#### Scenario: Folder of another account
- **WHEN** the agent passes the Sent folder of one account with the id of another account
- **THEN** the tool fails, says the folder belongs to another account and syncs nothing

### Requirement: Unsubscribe tool
The MCP server SHALL offer `unsubscribe`, which unsubscribes from the sender of one message like the
reader's Unsubscribe action and returns the method and the time of the request. It SHALL fetch the
message first when its unsubscribe target is not known yet. When the user already asked to
unsubscribe from that sender, the tool SHALL return that earlier time, say it is an earlier
request, and send nothing.

In an approval-required conversation it SHALL ask an approval that names the sender and the method,
and for a `mail` target also the sending account and the address. With an access token a `oneClick`
target SHALL need the `cleanup` level and a `mail` target SHALL be refused, because it sends mail.
A message without a target SHALL fail the call, and a `link` target SHALL fail with the page's URL.

#### Scenario: One-click with approval
- **WHEN** the agent calls `unsubscribe` for a newsletter with a `oneClick` target in an
  approval-required conversation and the user approves
- **THEN** the request is sent and the tool returns method `oneClick` and the time

#### Scenario: Message outside the inbox
- **WHEN** the agent calls `unsubscribe` for an archived newsletter that was never opened
- **THEN** Kinglet fetches the message, finds its target and the message stays unread

#### Scenario: Asked before
- **WHEN** the user unsubscribed from `news@example.org` on 14 December and the agent calls
  `unsubscribe` for another message of that sender
- **THEN** the tool returns 14 December as an earlier request and no request is sent

#### Scenario: Email needed
- **WHEN** an agent with a `cleanup` token calls `unsubscribe` for a message with a `mail` target
- **THEN** the tool reports that this sender needs an email and nothing is sent

#### Scenario: Triage token
- **WHEN** an agent with a `triage` token calls `unsubscribe`
- **THEN** the tool reports that unsubscribing needs the Clean up level and nothing is sent

### Requirement: Search a date range
`search_messages` SHALL accept an optional `since` and `until`, each a date with a time, and SHALL
then only return messages dated from `since` up to and including `until`, newest first: by date,
then by position in the folder, then by id. When more messages match than the limit, the result
SHALL hold a cursor `next`, and `next` SHALL be null otherwise. A search with the same values and
`cursor` set to `next` SHALL return the messages that follow, none of them twice, also when many
messages share one date or messages of the earlier page were moved meanwhile.

#### Scenario: Next page
- **WHEN** the agent got the 50 newest messages of a folder with `next` and searches again with
  `cursor` set to it
- **THEN** it gets the messages that follow, and `next` is null when no more follow

#### Scenario: One date
- **WHEN** 60 messages of a folder share one date
- **THEN** two searches with limit 50, the second with the cursor, return each of them once

#### Scenario: Start date
- **WHEN** the agent searches with `since` 1 January 2026, 00:00
- **THEN** no older message is returned
