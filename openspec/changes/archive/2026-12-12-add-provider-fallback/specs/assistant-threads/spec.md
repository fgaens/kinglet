## ADDED Requirements

### Requirement: Retry a failed turn
The system SHALL let the user retry the last user message of an idle or failed thread, with the
same agent or with another available agent, without adding the message again. Retrying a
running thread SHALL fail as busy.

#### Scenario: Retry with the same agent
- **WHEN** a turn failed and the user picks "Retry"
- **THEN** the last user message is sent to the same agent again and the thread shows one copy
  of it

#### Scenario: Retry with the other agent
- **WHEN** Claude failed and the user picks "Retry with Codex"
- **THEN** the thread's agent becomes Codex, a notice "Continued with Codex" is added and Codex
  receives the earlier conversation, the email context and the last user message

### Requirement: Carry the conversation to a new session
When a turn starts without a provider session in a thread that already has messages, the system
SHALL put the earlier user and assistant messages (newest 20,000 characters) and the email
context before the user's message in the prompt.

#### Scenario: Follow-up after switching
- **WHEN** the user switched a thread to Codex and later sends another message
- **THEN** Codex resumes its own session and gets only the new message
