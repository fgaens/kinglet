## ADDED Requirements

### Requirement: Export a conversation
The conversation header SHALL offer "Copy as Markdown" and "Download as Markdown". The Markdown
SHALL start with the title, the agent, the start date and, when known, the token and cost
totals, followed by the messages in order. Tool calls, approvals, questions and notices SHALL
appear as short lines without tool inputs or outputs.

#### Scenario: Copy
- **WHEN** the user copies the conversation "Summarize unread"
- **THEN** the clipboard holds Markdown starting with "# Summarize unread" and the notice
  "Copied as Markdown" is shown

#### Scenario: Download
- **WHEN** the user downloads the conversation "Lunch on Thursday?"
- **THEN** the browser saves `lunch-on-thursday.md`

#### Scenario: Tool call
- **WHEN** the conversation searched mail
- **THEN** the export has the line "- Used Search mail (completed)" and no search results
