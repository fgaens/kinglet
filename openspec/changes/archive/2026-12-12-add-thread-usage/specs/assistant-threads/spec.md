## ADDED Requirements

### Requirement: Conversation usage totals
The system SHALL keep, per conversation, the total input tokens, output tokens, number of
completed turns and, when the agent reports one, the total estimated cost in USD. For agents that
report running totals per session it SHALL add only the increase since the last report of the
same session, and the full report after a reset or for a new session.

#### Scenario: Two Claude turns in one session
- **WHEN** Claude reports running totals of 1,000 then 1,600 input tokens and $0.01 then $0.025
  in the same session
- **THEN** the conversation totals are 1,600 input tokens, $0.025 and 2 turns

#### Scenario: Codex turn without cost
- **WHEN** Codex reports 500 input and 80 output tokens for a turn without cost
- **THEN** the totals grow by those tokens and the cost stays unknown

### Requirement: Usage in the assistant panel
The conversation header and the conversation list SHALL show the total tokens in compact form
and the cost when known.

#### Scenario: Header
- **WHEN** a conversation used 18,400 tokens for $0.06
- **THEN** its header shows "18.4k tokens · $0.06"
