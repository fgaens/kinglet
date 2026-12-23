# sender-destinations Specification

## Purpose
Defines sender destinations: how Kinglet routes each sender's mail to the Inbox, The Feed or Paper
Trail as a local layer over IMAP, and how the user and the assistant change a sender's destination.

## Requirements

### Requirement: Sender destinations
The system SHALL keep at most one destination per normalized sender address across all accounts:
`imbox`, `feed` or `paperTrail`. A sender without a destination, and mail without a sender address,
SHALL belong to the Inbox. Destinations SHALL work whether the Screener is on or off, SHALL never
move, change or delete mail on the server, and a change SHALL apply to the sender's past and future
mail.

#### Scenario: Default
- **WHEN** mail arrives from `jane@example.com`, who has no destination
- **THEN** it is listed in the Inbox

#### Scenario: Move sender to The Feed
- **WHEN** the Inbox holds two messages from `news@example.org` and the user moves that sender to The
  Feed
- **THEN** both messages leave the Inbox and are listed in The Feed, and a third message from
  `News@Example.org` that arrives later is listed in The Feed too

#### Scenario: Screener off
- **WHEN** the Screener is off and the user moves `receipts@example.com` to Paper Trail
- **THEN** that sender's mail is listed in Paper Trail and the sender has no screening decision

### Requirement: Inbox and account inboxes
The "Inbox" entry at the top of the sidebar SHALL list the inbox mail of all accounts whose sender's
destination is the Inbox (stored as `imbox`). Each account's own Inbox folder SHALL keep listing all
mail in the folder regardless of destination.

#### Scenario: Raw folder
- **WHEN** `news@example.org` is in The Feed
- **THEN** its mail is not in the Inbox at the top of the sidebar but is still listed in the account's own
  Inbox folder

### Requirement: The Feed
The sidebar SHALL show "The Feed" with the unread count of Feed mail. The Feed SHALL list inbox mail
of Feed senders newest first with a longer preview per message. Selecting a message SHALL open it
inline with its actions, which marks it read. "Mark all as read" SHALL mark all Feed mail read.

#### Scenario: Read inline
- **WHEN** the user selects "This week in tech" in The Feed
- **THEN** its body is shown in the Feed list and it is marked read

#### Scenario: Mark all as read
- **WHEN** The Feed holds three unread messages and the user clicks "Mark all as read"
- **THEN** all three are read and the Feed count disappears

### Requirement: Paper Trail
The sidebar SHALL show "Paper Trail" with the unread count of Paper Trail mail. Paper Trail SHALL show
one bundle per sender, newest first, with the sender, the number of messages, the latest subject and
date and whether any message is unread. Expanding a bundle SHALL list that sender's messages, which
open in the reader.

#### Scenario: Bundles
- **WHEN** `orders@example.com` sent "Order 1" and "Order 2" and `alerts@example.net` sent "Login
  alert", all in Paper Trail
- **THEN** Paper Trail shows two bundles, "orders@example.com" with 2 messages and latest subject
  "Order 2", and "alerts@example.net" with 1

### Requirement: Move sender to
From Sender options beside From, the reader toolbar and the `d` key the user SHALL be able to move the current message's
sender to the Inbox, The Feed or Paper Trail. When the message no longer belongs to the shown view,
the next message SHALL be selected.

#### Scenario: Shortcut
- **WHEN** a message from `news@example.org` is open in the Inbox and the user presses `d` and picks
  The Feed
- **THEN** the sender's mail moves to The Feed and the next Inbox message is selected

### Requirement: Destination suggestions
The user SHALL be able to ask the selected assistant to suggest a category for existing senders
without a destination, at most 30 per run, using the Screener's categories. A suggestion whose
category maps to The Feed (newsletter) or Paper Trail (receipt, notification) SHALL be shown as a
proposal the user can apply one by one or all at once. Suggestions SHALL never change a destination
by themselves.

#### Scenario: Review and apply
- **WHEN** the assistant answers that `news@example.org` is a newsletter and `jane@example.com` a
  person
- **THEN** `news@example.org` shows the proposal The Feed, `jane@example.com` shows none, both stay
  in the Inbox, and applying the proposal moves `news@example.org` to The Feed

### Requirement: Destinations settings
Settings SHALL have a Senders section with the number of senders per destination and a sender
list searchable by name and address showing each sender's destination, notification preference,
screening decision and message count. The destination and the notification preference SHALL be
changeable per sender; while the Screener is on the screening decision SHALL be changeable too.

#### Scenario: Search and change
- **WHEN** the user searches "orders" and sets `orders@example.com` to Paper Trail
- **THEN** the list shows only matching senders and the Paper Trail count goes up by one

#### Scenario: Notification preference
- **WHEN** the user sets `news@example.org` to "Always notify"
- **THEN** its preference is `always` and its destination is unchanged
