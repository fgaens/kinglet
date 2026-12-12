# mail-actions Specification

## Purpose
Lets the user (and later agents) triage mail: change read and flag state and move messages between
folders, with the change visible immediately and applied on the mail server.

## Requirements

### Requirement: Flags
The system SHALL mark one or more messages read or unread and flagged or unflagged on the mail
server and locally.

#### Scenario: Mark unread
- **WHEN** the user marks an opened message as unread
- **THEN** it shows as unread in every connected client and `\Seen` is removed on the server

### Requirement: Move by role
The system SHALL move messages to the account's archive, trash, junk or inbox folder by role, or to
a specific folder of the same account. When the account has no folder with the requested role the
action SHALL fail with a message naming the missing folder and leave the messages in place.

#### Scenario: Archive
- **WHEN** the user archives a message in the iCloud inbox
- **THEN** it disappears from the inbox list and is in the Archive folder on the server

#### Scenario: No archive folder
- **WHEN** the account has no `\Archive` folder
- **THEN** archiving fails with "This account has no archive folder" and the message stays

### Requirement: Delete
The system SHALL move deleted messages to the trash folder, and SHALL permanently delete messages
that are already in the trash.

#### Scenario: Delete from trash
- **WHEN** the user deletes a message that is in the trash
- **THEN** it is expunged on the server

### Requirement: Keyboard shortcuts
The client SHALL offer shortcuts on the message list and reader: `j`/`k` next and previous,
`e` archive, `#` delete, `s` flag, `u` toggle unread, `r` reply, `a` reply all, `f` forward,
`c` compose. Shortcuts SHALL NOT fire while typing in a text field.

#### Scenario: Archive with keyboard
- **WHEN** a message is selected and the user presses `e`
- **THEN** the message is archived and the next message is selected
