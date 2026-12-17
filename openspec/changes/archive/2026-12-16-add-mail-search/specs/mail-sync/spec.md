## ADDED Requirements

### Requirement: Messages found by a search
The system SHALL store messages found on the mail server outside the loaded part of a folder, and
SHALL keep them out of everything but search results (also the assistant's), Snoozed, Reply Later
and the lists of muted and watched conversations until the folder is loaded that far back. Until
then they SHALL NOT be listed or counted in a folder or inbox, triaged, notified about, or used to
decide on a sender, and SHALL NOT change which older messages are loaded next. Searching again SHALL
refresh the flags of those it matches, in Kinglet or only on the mail server, and remove those that
no longer exist. A search SHALL NOT store or clear the UIDVALIDITY of a folder that sync loads: when
the server's differs, the search SHALL skip that folder, start a sync and report the folder as
changed on the mail server; when none is stored yet, it SHALL search without storing it. "Find more"
SHALL search a folder anew when its UIDVALIDITY changed since the previous step.

#### Scenario: No gap in the folder
- **WHEN** a folder holds its newest 500 messages, a search finds message 3 000, and the user loads
  older messages in that folder
- **THEN** messages 501 to 600 are added and message 3 000 is not listed there yet

#### Scenario: Folder that was never opened
- **WHEN** a search found one message in a folder that was never opened and the user opens that folder
- **THEN** its newest 500 messages are loaded

#### Scenario: Search changes nothing else
- **WHEN** a search finds an old inbox message from a sender without a Screener decision
- **THEN** the sender gets no decision, no notification is shown and no agent turn starts

#### Scenario: Deleted on another device
- **WHEN** a found message is deleted on a phone and the user searches the server for it again
- **THEN** it is no longer listed

#### Scenario: Folder was rebuilt on the server
- **WHEN** the UIDVALIDITY of a folder that was never opened changed and the folder holds found
  messages
- **THEN** opening or moving those messages fails without touching another message, and the next
  server search discards them and finds the messages anew

#### Scenario: Inbox was rebuilt on the server
- **WHEN** the UIDVALIDITY of the inbox changed and the user searches the mail server before the
  next sync
- **THEN** the search reports the inbox as changed on the mail server, sync loads it anew, and none
  of its messages is notified about as new mail or starts an agent turn

#### Scenario: Search before the first sync
- **WHEN** the user searches the mail server before the first sync of a new account's inbox finished
- **THEN** the found messages are listed and that first sync notifies about none of its messages

#### Scenario: Find more after a rebuild
- **WHEN** a folder was rebuilt on the server after a search found mail in it and the user presses
  "Find more"
- **THEN** that folder is searched anew and no message is listed that does not match
