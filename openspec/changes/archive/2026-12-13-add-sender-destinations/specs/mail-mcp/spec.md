## ADDED Requirements

### Requirement: Sender tools
The MCP server SHALL offer `list_senders`, which lists senders with address, name, destination,
screening decision and message count, filtered by destination or a search text, and
`set_sender_destination`, which moves one sender to the Imbox, The Feed or Paper Trail after the user
approves it. Both SHALL work whether the Screener is on or off.

#### Scenario: Move with approval
- **WHEN** the agent calls `set_sender_destination` with `news@example.org` and `feed` and the user
  approves
- **THEN** the sender's mail is listed in The Feed

#### Scenario: Declined
- **WHEN** the user declines that approval
- **THEN** the destination does not change and the tool reports that the user declined

#### Scenario: List by destination
- **WHEN** the agent calls `list_senders` with destination `feed`
- **THEN** it receives only senders in The Feed
