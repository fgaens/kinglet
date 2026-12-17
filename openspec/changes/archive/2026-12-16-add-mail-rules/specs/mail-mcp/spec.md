## MODIFIED Requirements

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

## ADDED Requirements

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
