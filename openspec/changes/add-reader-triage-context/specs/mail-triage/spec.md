## ADDED Requirements

### Requirement: Triage reason in the reader
The reader SHALL show a triaged message's label and the reason triage gave, under the message
headers, in every layout. A message without a triage result SHALL show no line. The reason SHALL
NOT depend on hovering.

#### Scenario: Needs reply
- **WHEN** the user opens a message labelled `reply` with the reason "Jane asks to move lunch to
  Friday"
- **THEN** the reader shows "Needs reply · Jane asks to move lunch to Friday"

#### Scenario: Empty reason
- **WHEN** the user opens a message labelled `updates` with an empty reason
- **THEN** the reader shows the label alone

#### Scenario: Not triaged
- **WHEN** the user opens a message that triage has not labelled
- **THEN** no triage line is shown

#### Scenario: Device without the assistant
- **WHEN** a paired browser without `assistant` opens the same message
- **THEN** it shows the same label and reason
