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
then only return messages dated from `since` up to and including `until`, newest first. An agent can
so page through a folder by passing the date of the oldest message it received as `until`.

#### Scenario: Next page
- **WHEN** the agent got the 50 newest messages of a folder and searches again with `until` set to
  the date of the oldest of them
- **THEN** it gets that message again, followed by the next older ones

#### Scenario: Start date
- **WHEN** the agent searches with `since` 1 January 2026, 00:00
- **THEN** no older message is returned
