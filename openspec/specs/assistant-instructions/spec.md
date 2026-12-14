# assistant-instructions Specification

## Purpose
Defines how the standing instructions the user writes in Settings reach every agent turn, and
that they add to the built-in prompts without replacing them.

## Requirements

### Requirement: Instructions in every agent turn
The server SHALL add the user's standing instructions from `assistant.instructions` to the system
prompt of every agent turn it starts: assistant conversations, triage, reply drafts and sender
suggestions. The instructions SHALL follow the built-in prompt inside `<user_instructions>` tags,
introduced as the user's own instructions that apply where relevant to the task and that do not
replace the built-in rules or the required answer format.

#### Scenario: Assistant conversation
- **WHEN** the instructions are "Answer in Dutch." and the user sends a message to the assistant
- **THEN** the turn's system prompt holds the built-in prompt followed by
  `<user_instructions>` with "Answer in Dutch."

#### Scenario: Reply draft
- **WHEN** the instructions are "Sign off with Groeten, Jane." and the user requests a reply draft
- **THEN** the drafting turn's system prompt holds those instructions

#### Scenario: Triage keeps its format
- **WHEN** the instructions are "Mail from my accountant always needs a reply." and triage runs
- **THEN** the triage turn's system prompt holds those instructions after the rule to answer with
  JSON only

### Requirement: Empty instructions
When the instructions are empty or only whitespace the server SHALL use the built-in system prompt
unchanged.

#### Scenario: Default
- **WHEN** no instructions were ever saved and triage runs
- **THEN** the triage turn's system prompt equals the built-in triage prompt

### Requirement: Changes apply to the next turn
The server SHALL read the instructions when a turn starts, so a change applies to the next turn of
any conversation, including one that resumes an earlier session.

#### Scenario: Changed between turns
- **WHEN** the user sends a message, changes the instructions to "Be brief." and sends another
  message in the same conversation
- **THEN** the second turn's system prompt holds "Be brief." and the first one's did not
