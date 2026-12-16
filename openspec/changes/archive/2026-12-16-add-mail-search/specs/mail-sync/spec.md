## ADDED Requirements

### Requirement: Messages found by a search
The system SHALL store messages found on the mail server outside the loaded part of a folder, and
SHALL keep them out of everything but search results (also the assistant's), Snoozed, Reply Later
and the lists of muted and watched conversations until the folder is loaded that far back. Until
then they SHALL NOT be listed or counted in a folder or inbox, triaged, notified about, or used to
decide on a sender, and SHALL NOT change which older messages are loaded next. Searching again SHALL
refresh their flags and remove those that no longer exist.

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
- **WHEN** the UIDVALIDITY of a folder with found messages changed
- **THEN** opening or moving those messages fails without touching another message, and the next
  server search discards them and finds the messages anew
