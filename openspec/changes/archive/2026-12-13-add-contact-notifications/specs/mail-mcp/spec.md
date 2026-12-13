## ADDED Requirements

### Requirement: Sender notification tool
The MCP server SHALL offer `set_sender_notifications`, which sets one sender's notification
preference to `default`, `always` or `never` after the user approves it, and `list_senders` SHALL
report each sender's preference.

#### Scenario: Set with approval
- **WHEN** the agent calls `set_sender_notifications` with `jane@example.com` and `always` and the
  user approves
- **THEN** the sender's preference is `always`

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** the preference does not change and the tool reports that the user declined
