## ADDED Requirements

### Requirement: Withdraw alerts for mail a rule moved
When a rule's run on new mail moves, deletes or screens out a message after Kinglet announced it
in a new-mail notification, every connected client SHALL close the desktop notification it shows
for that message. A notification that names several messages SHALL stay. A message the rule moved
before its alert was sent SHALL NOT be announced. Paired devices without the `assistant`
permission SHALL close it too. Moves and deletes by the user SHALL NOT withdraw a notification.

#### Scenario: Archived by a rule
- **WHEN** "Weekly digest" was announced at the deadline while "Newsletters" was still running,
  and "Newsletters" then archives it
- **THEN** its desktop notification disappears on the Mac and on the paired browser

#### Scenario: Screened out
- **WHEN** an announced message's sender is screened out by a rule and the mail is moved
- **THEN** its desktop notification disappears

#### Scenario: Moved before the alert went out
- **WHEN** the rule archives a message between the decision to announce it and the alert
- **THEN** no notification is shown for it

#### Scenario: Several messages
- **WHEN** "6 new messages" was shown and a rule archives one of them
- **THEN** that notification stays

#### Scenario: Moved by the user
- **WHEN** the user archives an announced message in another mail app
- **THEN** its notification stays

#### Scenario: Reloaded page
- **WHEN** the page reloaded after showing the notification and a rule then moves the message
- **THEN** the notification stays, and clicking it opens the message in its new folder
