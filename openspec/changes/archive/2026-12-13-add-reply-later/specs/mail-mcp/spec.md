## ADDED Requirements

### Requirement: Reply Later tools
The MCP server SHALL offer `list_reply_later`, which lists the Reply later pile with entry id,
account, subject, sender, added time, the message id to reply to, snooze time and draft state;
`add_to_reply_later`, which adds the conversation of a message after the user approves it; and
`remove_from_reply_later`, which removes an entry after the user approves it.

#### Scenario: Add with approval
- **WHEN** the agent calls `add_to_reply_later` with the id of "Lunch on Thursday?" and the user
  approves "Add to Reply later"
- **THEN** the conversation is in the pile

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** the pile does not change and the tool reports that the user declined

#### Scenario: List
- **WHEN** the agent calls `list_reply_later`
- **THEN** it receives the entries without an approval
