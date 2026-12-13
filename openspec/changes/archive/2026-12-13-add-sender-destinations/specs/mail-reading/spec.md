## MODIFIED Requirements

### Requirement: Folder navigation
The client SHALL list accounts with their folders in the sidebar, inbox first, then the other
role folders, then the rest alphabetically, each with its unread count. A unified "Imbox" entry
SHALL list the inbox mail of all accounts from senders whose destination is the Imbox, with the
Imbox unread count.

#### Scenario: Unified inbox
- **WHEN** two accounts are connected and the user opens "Imbox"
- **THEN** Imbox messages of both inboxes are listed together, newest first, each with its account
  marked
