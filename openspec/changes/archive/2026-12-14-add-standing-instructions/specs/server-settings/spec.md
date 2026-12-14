## ADDED Requirements

### Requirement: Assistant settings
The settings SHALL hold `assistant.instructions`, a text of at most 4000 characters that is empty
by default. A patch with a longer text SHALL be refused and change nothing.

#### Scenario: Default
- **WHEN** no settings file exists
- **THEN** `settings.get` returns `assistant.instructions` as an empty text

#### Scenario: Saved
- **WHEN** the client sends the patch `{"assistant":{"instructions":"Answer in Dutch."}}`
- **THEN** the file holds `{"assistant":{"instructions":"Answer in Dutch."}}` and the other
  settings keep their values

#### Scenario: Cleared
- **WHEN** the client sends the patch `{"assistant":{"instructions":""}}` after that
- **THEN** the file holds `{}`

#### Scenario: Too long
- **WHEN** the client sends instructions of 4001 characters
- **THEN** the update fails and the stored instructions do not change
