## ADDED Requirements

### Requirement: Screener section
Settings SHALL have a Screener section with switches for "Screen first-time senders" and "Move
screened-out mail to a Screened Out folder", an explanation that mail stays on the server and is
never deleted, and, while the Screener is on, how many senders were allowed when it was turned on.

#### Scenario: Turn on
- **WHEN** the user switches on "Screen first-time senders" with mail from three senders in the inbox
- **THEN** the section says 3 senders were allowed

#### Scenario: Move switch needs the Screener
- **WHEN** the Screener is off
- **THEN** the move switch is disabled
