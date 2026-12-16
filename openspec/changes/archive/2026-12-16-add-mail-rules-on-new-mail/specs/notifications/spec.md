## MODIFIED Requirements

### Requirement: Assistant notifications
The system SHALL notify when an assistant conversation finishes a turn, starts waiting for an
approval, asks a question, or fails, each only while its type is switched on in the server
settings. A rule run on new mail SHALL only notify when it fails.

#### Scenario: Reply finished
- **WHEN** a Claude turn in "Summarize unread" completes
- **THEN** a notification "Summarize unread" with body "Claude replied" is streamed

#### Scenario: Approval needed
- **WHEN** a conversation starts waiting for an approval
- **THEN** a notification with body "Claude needs your approval" is streamed

#### Scenario: Type switched off
- **WHEN** `notifications.assistant.finished` is off and a Claude turn completes
- **THEN** no notification is streamed

#### Scenario: Rule on new mail
- **WHEN** "Newsletters" finishes a run on a newsletter that just arrived
- **THEN** no notification is streamed
