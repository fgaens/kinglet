## ADDED Requirements

### Requirement: Writing style setting
The settings SHALL hold `assistant.writingStyle`, a text of at most 2000 characters that is empty
by default. A patch with a longer text SHALL be refused and change nothing, and a patch of the
style SHALL keep the instructions.

#### Scenario: Default
- **WHEN** no settings file exists
- **THEN** `settings.get` returns `assistant.writingStyle` as an empty text

#### Scenario: Saved next to the instructions
- **WHEN** the instructions are "Answer in Dutch." and the client sends the patch
  `{"assistant":{"writingStyle":"- Short"}}`
- **THEN** the file holds
  `{"assistant":{"instructions":"Answer in Dutch.","writingStyle":"- Short"}}`

#### Scenario: Too long
- **WHEN** the client sends a style of 2001 characters
- **THEN** the update fails and the stored style does not change
