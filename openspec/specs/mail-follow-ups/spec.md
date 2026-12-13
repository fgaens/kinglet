# mail-follow-ups Specification

## Purpose
Reminds the user to follow up on sent mail that got no reply within a chosen number of days, and
lists those conversations under Waiting.

## Requirements

### Requirement: Remind on send
The system SHALL accept an optional `followUpDays` (1 to 30) when sending and, after a
successful send, track the sent message with a reminder time that many days later.

#### Scenario: Send with reminder
- **WHEN** the user sends a message with "Remind me in 3 days"
- **THEN** `followUps.list` returns it as waiting with a reminder three days after sending

#### Scenario: Send without reminder
- **WHEN** the user sends without a reminder
- **THEN** nothing is tracked

### Requirement: Reply detection
The system SHALL mark a waiting follow-up as replied when a message of the same account that
is not in Sent or Drafts refers to it through In-Reply-To or References, and SHALL stop listing
it.

#### Scenario: Reply arrives
- **WHEN** a reply to a tracked message is synced
- **THEN** after the next check the follow-up is no longer listed and clients are notified

### Requirement: Due and dismiss
A waiting follow-up whose reminder time has passed SHALL be listed as due. The user SHALL be able
to dismiss a follow-up, which removes it from the list.

#### Scenario: Reminder passes
- **WHEN** the reminder time of a follow-up without reply has passed
- **THEN** it is listed as due and the Waiting view shows it first

### Requirement: Waiting view
The web app SHALL show a "Waiting" sidebar entry with the number of due follow-ups and a view
listing tracked messages with recipients, sent time and reminder time, with "Follow up" and
"Dismiss" actions.

#### Scenario: Follow up
- **WHEN** the user clicks "Follow up" on a due item
- **THEN** compose opens addressed to the same recipients with a `Re:` subject
