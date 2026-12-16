## ADDED Requirements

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
