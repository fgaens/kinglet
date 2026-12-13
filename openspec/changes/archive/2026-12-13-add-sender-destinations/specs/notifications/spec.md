## MODIFIED Requirements

### Requirement: New mail notifications
The system SHALL notify about messages that arrive in an inbox unread from senders whose
destination is the Imbox, except messages of a muted conversation and, while the Screener is on,
messages from pending or denied senders. Messages loaded as older history and messages present
before an account was added SHALL NOT be notified.

#### Scenario: New message
- **WHEN** an unread message from "Jane Doe" with subject "Lunch" arrives in an inbox
- **THEN** a notification "Jane Doe" with body "Lunch" is streamed

#### Scenario: Muted conversation
- **WHEN** a reply to a muted conversation arrives
- **THEN** no notification is streamed

#### Scenario: Screened sender
- **WHEN** the Screener is on and a first message from a new sender arrives
- **THEN** no notification is streamed

#### Scenario: Feed and Paper Trail
- **WHEN** a message arrives from a sender in The Feed or Paper Trail
- **THEN** no notification is streamed

#### Scenario: Several messages at once
- **WHEN** five new messages arrive in one sync
- **THEN** one notification "5 new messages" is shown

#### Scenario: New account
- **WHEN** the user adds an account whose inbox already holds unread mail
- **THEN** no notification is streamed for that mail
