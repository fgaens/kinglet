# assistant-suggestions Specification

## Purpose
Offers one-click prompts for the open message, such as a summary or a reply draft, that start an
assistant conversation about it.

## Requirements

### Requirement: Suggestions from context
The system SHALL suggest prompts for the open message: always "Summarize"; "Draft a reply"
unless the sender looks like an automated address (no-reply, notifications, mailer-daemon);
"To-dos and dates" when the subject or text mentions a date, weekday, deadline or meeting; and
"Translate" when most letters are outside the Latin script. Without an open message it SHALL
suggest "What needs my attention?", "Waiting on my reply" and "Summarize unread".

#### Scenario: Automated sender
- **WHEN** the open message is from `no-reply@example.com`
- **THEN** "Draft a reply" is not suggested and "Summarize" is

#### Scenario: Deadline mentioned
- **WHEN** the text says "please review before Friday"
- **THEN** "To-dos and dates" is suggested

### Requirement: One-click start
Choosing a suggestion SHALL start a new assistant thread with the first available agent in
approval-required mode, with the open message as context when there is one, open the assistant
and show the new thread. When no agent is available the chips SHALL not be shown.

#### Scenario: Summarize from the reader
- **WHEN** the user clicks "Summarize" under an open message
- **THEN** the assistant opens on a new thread about that message whose first prompt asks for a
  summary
