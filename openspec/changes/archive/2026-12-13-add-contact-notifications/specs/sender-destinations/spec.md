## MODIFIED Requirements

### Requirement: Destinations settings
Settings SHALL have a Destinations section with the number of senders per destination and a sender
list searchable by name and address showing each sender's destination, notification preference,
screening decision and message count. The destination and the notification preference SHALL be
changeable per sender; while the Screener is on the screening decision SHALL be changeable too.

#### Scenario: Search and change
- **WHEN** the user searches "orders" and sets `orders@example.com` to Paper Trail
- **THEN** the list shows only matching senders and the Paper Trail count goes up by one

#### Scenario: Notification preference
- **WHEN** the user sets `news@example.org` to "Always notify"
- **THEN** its preference is `always` and its destination is unchanged
