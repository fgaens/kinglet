## ADDED Requirements

### Requirement: Queue follow-up messages
While a conversation is answering, waiting for an approval or waiting for an answer, sending a
message SHALL queue it. The assistant panel SHALL show queued messages above the composer in
order, each with Remove.

#### Scenario: Queue while answering
- **WHEN** the user sends "Also check Grace's mail" while Claude is answering
- **THEN** the message appears as queued and the running turn continues

#### Scenario: Remove
- **WHEN** the user removes a queued message
- **THEN** it is not sent

### Requirement: Send queued messages in order
After a turn completes, the system SHALL send the first queued message as the next turn, until
the queue is empty. Stopping a turn or a failed turn SHALL pause the queue; each paused message
SHALL offer Send.

#### Scenario: Drain
- **WHEN** two messages are queued and the running turn completes
- **THEN** the first is sent, and after its reply the second is sent

#### Scenario: Stop pauses
- **WHEN** the user stops the turn while a message is queued
- **THEN** the message stays queued until the user sends it

#### Scenario: Survives a reload
- **WHEN** the page reloads while a message is queued
- **THEN** the queued message is still shown
