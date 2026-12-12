## ADDED Requirements

### Requirement: Ask the user
The MCP server SHALL offer an `ask_user` tool that asks the user one to four multiple-choice
questions, each with a header of at most 12 characters and two to four options, and returns the
answers. It SHALL not need an approval.

#### Scenario: Answered
- **WHEN** an agent calls `ask_user` with one question and the user answers "Casual"
- **THEN** the tool returns `{ answers: [{ question, answer: "Casual" }] }`

#### Scenario: Skipped
- **WHEN** the user skips
- **THEN** the tool fails with "The user skipped the question"
