# mail-mute Specification

## Purpose
Lets the user mute a conversation so later messages in it stay out of the inbox until it is unmuted.

## Requirements

### Requirement: Mute a conversation
The system SHALL let the user mute the conversation of a message. Muting SHALL mark that
message read and move it to the account's archive folder, and SHALL remember the conversation
by the Message-IDs it knows (the message's own, In-Reply-To and References).

#### Scenario: Mute from the reader
- **WHEN** the user mutes an inbox message
- **THEN** it is read, in Archive, and `conversations.muted` lists its conversation

### Requirement: Keep muted conversations out of the inbox
When a message that refers to a muted conversation through its Message-ID, In-Reply-To or
References arrives in an inbox, the system SHALL mark it read and move it to the archive folder,
and SHALL add its Message-ID to the conversation.

#### Scenario: Reply to a muted thread
- **WHEN** a reply to a muted message arrives in the inbox
- **THEN** it ends up read in Archive and the inbox does not show it

#### Scenario: Unrelated mail
- **WHEN** a message without a link to a muted conversation arrives
- **THEN** it stays in the inbox

### Requirement: Unmute
The system SHALL let the user unmute a conversation; later messages then stay in the inbox.
The reader SHALL show "Unmute conversation" for messages of a muted conversation and "Mute
conversation" otherwise, also reachable with the `m` shortcut.

#### Scenario: Unmute
- **WHEN** the user unmutes a conversation and a new reply arrives
- **THEN** the reply stays in the inbox
