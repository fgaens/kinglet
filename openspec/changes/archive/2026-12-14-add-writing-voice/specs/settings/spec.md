## ADDED Requirements

### Requirement: Writing style field
The Assistant section SHALL have a "Writing style" text field below the standing instructions, with
a note that reply drafts and the assistant follow it, a count of the characters used out of 2000
and its own Save button that is enabled only while the text differs from the saved style. A "Learn
from sent mail" button SHALL ask the first available agent for a style guide, show that it is
working, and put the answer in the field as an unsaved edit together with the number of sent
messages it read. The button SHALL be disabled with an explanation while no agent is available. A
failed attempt SHALL show the error and keep the field as it was.

#### Scenario: Learn
- **WHEN** the user presses "Learn from sent mail" and the server answers with "- Writes in Dutch"
  from 12 messages
- **THEN** the field shows "- Writes in Dutch", the section says it read 12 sent messages and
  Save is enabled

#### Scenario: Learned text is not saved yet
- **WHEN** the user learned a style and leaves Settings without pressing Save
- **THEN** `assistant.writingStyle` is unchanged

#### Scenario: No agent
- **WHEN** no agent is signed in
- **THEN** "Learn from sent mail" is disabled and the section says an agent is needed

#### Scenario: Learning fails
- **WHEN** the server answers that there is no sent mail to learn from
- **THEN** the section shows that message and the field keeps its text
