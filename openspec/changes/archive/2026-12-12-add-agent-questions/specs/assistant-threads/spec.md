## ADDED Requirements

### Requirement: Structured questions
When the agent asks the user a question through `ask_user`, the conversation SHALL show a
question card and wait with status "awaiting answer". The card SHALL show each question with its
options as buttons (one choice, or several when the question allows multiple), an "Other"
free-text answer, and Submit and Skip. Submitting SHALL return the answers to the agent and let
the turn continue; Skip SHALL tell the agent the user did not answer.

#### Scenario: Pick an option
- **WHEN** the agent asks "Which tone should the reply have?" with options "Formal" and "Casual"
  and the user picks "Casual" and submits
- **THEN** the agent receives "Casual" and the card shows the answer

#### Scenario: Other
- **WHEN** the user types "Friendly but short" as Other and submits
- **THEN** the agent receives "Friendly but short"

#### Scenario: Skip
- **WHEN** the user skips the question
- **THEN** the agent is told the user skipped it and the card shows "Skipped"

#### Scenario: Stop while waiting
- **WHEN** the user stops the turn while a question is waiting
- **THEN** the question shows "Skipped" and the conversation is idle

#### Scenario: Notification
- **WHEN** a conversation starts waiting for an answer while the window is in the background
- **THEN** a notification with body "Claude has a question" is shown
