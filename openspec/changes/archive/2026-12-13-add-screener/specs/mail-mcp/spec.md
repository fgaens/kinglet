## ADDED Requirements

### Requirement: Screener tools
The MCP server SHALL offer `list_pending_senders`, which lists pending senders with address, name,
message count, subjects and suggestion, and `screen_sender`, which allows or denies one sender after
the user approves it. Both SHALL fail with a message while the Screener is off.

#### Scenario: Screen with approval
- **WHEN** the agent calls `screen_sender` with `sales@example.org` and `deny` and the user approves
- **THEN** the sender is denied

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** the decision does not change and the tool reports that the user declined
