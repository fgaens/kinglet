# mail-snooze Specification

## Purpose
Lets the user hide a message until a chosen time and bring it back to the inbox then.

## Requirements

### Requirement: Snooze messages
The system SHALL let the user snooze messages until a future instant and unsnooze them. A
snoozed message SHALL NOT appear in mailbox or all-inboxes lists and SHALL appear in the
`snoozed` list. `snooze.list` SHALL return each snoozed message id with its time.

#### Scenario: Snooze hides a message
- **WHEN** the user snoozes an inbox message until tomorrow
- **THEN** the inbox list no longer shows it and the snoozed list does

#### Scenario: Unsnooze
- **WHEN** the user unsnoozes a snoozed message
- **THEN** it shows in the inbox again and no longer in the snoozed list

### Requirement: Wake-up
The system SHALL check for due snoozes at least every 30 seconds, remove them, mark those
messages unread on the mail server and notify clients.

#### Scenario: Snooze expires
- **WHEN** a snooze's time has passed and the wake-up runs
- **THEN** the message is back in the inbox, unread, and the snoozed list is empty

### Requirement: Snooze choices
The system SHALL offer "Later today" (three hours from now, only before 18:00), "Tomorrow"
(08:00 the next day), "This weekend" (Saturday 09:00, only Monday to Thursday) and "Next week"
(Monday 08:00), in the user's local time, from the reader toolbar and the `b` shortcut.

#### Scenario: Friday evening
- **WHEN** it is Friday 19:00
- **THEN** the choices are "Tomorrow" and "Next week"
