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
The web app SHALL show a "Waiting for reply" sidebar entry with the number of due follow-ups and a view
listing tracked messages with recipients, sent time and reminder time, with "Follow up" and
"Dismiss" actions.

#### Scenario: Follow up
- **WHEN** the user clicks "Follow up" on a due item
- **THEN** compose opens addressed to the same recipients with a `Re:` subject

### Requirement: Add sent mail to Waiting
The system SHALL be able to track a message in a Sent folder that was sent without a reminder, or
from another app, with a reminder 1 to 30 days from the moment it is added. Only replies dated
after that moment SHALL mark it as replied. Adding a message that is already waiting SHALL move its
reminder and SHALL NOT create a second entry. A message outside a Sent folder or without a
Message-ID SHALL be refused.

#### Scenario: Sent from another app
- **WHEN** a request sent from another mail app is added with 14 days
- **THEN** Waiting lists it with its recipients, its sent time and a reminder 14 days from now

#### Scenario: Put back after an interim answer
- **WHEN** a request was answered with "we will handle this within 30 days" and is then added with
  30 days
- **THEN** it stays in Waiting, and leaves it when the next reply arrives

#### Scenario: Already waiting
- **WHEN** a waiting message with a reminder for tomorrow is added with 7 days
- **THEN** Waiting still holds one entry for it, with a reminder 7 days from now

#### Scenario: Received mail
- **WHEN** a message in the inbox is added
- **THEN** the call fails, says only sent mail can wait for a reply, and nothing is tracked
