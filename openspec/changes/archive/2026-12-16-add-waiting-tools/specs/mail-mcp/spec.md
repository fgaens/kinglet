## ADDED Requirements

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
