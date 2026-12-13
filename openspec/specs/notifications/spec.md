# notifications Specification

## Purpose
Tells the user about new mail and about assistant conversations that finish or need input, through
desktop notifications they opt into.

## Requirements

### Requirement: New mail notifications
The system SHALL notify about messages that arrive in an inbox unread from senders whose
destination is the Imbox, except messages of a muted conversation and, while the Screener is on,
messages from pending or denied senders. Messages loaded as older history and messages present
before an account was added SHALL NOT be notified.

#### Scenario: New message
- **WHEN** an unread message from "Jane Doe" with subject "Lunch" arrives in an inbox
- **THEN** a notification "Jane Doe" with body "Lunch" is streamed

#### Scenario: Muted conversation
- **WHEN** a reply to a muted conversation arrives
- **THEN** no notification is streamed

#### Scenario: Screened sender
- **WHEN** the Screener is on and a first message from a new sender arrives
- **THEN** no notification is streamed

#### Scenario: Feed and Paper Trail
- **WHEN** a message arrives from a sender in The Feed or Paper Trail
- **THEN** no notification is streamed

#### Scenario: Several messages at once
- **WHEN** five new messages arrive in one sync
- **THEN** one notification "5 new messages" is shown

#### Scenario: New account
- **WHEN** the user adds an account whose inbox already holds unread mail
- **THEN** no notification is streamed for that mail

### Requirement: Assistant notifications
The system SHALL notify when an assistant conversation finishes a turn, starts waiting for an
approval, or fails.

#### Scenario: Reply finished
- **WHEN** a Claude turn in "Summarize unread" completes
- **THEN** a notification "Summarize unread" with body "Claude replied" is streamed

#### Scenario: Approval needed
- **WHEN** a conversation starts waiting for an approval
- **THEN** a notification with body "Claude needs your approval" is streamed

### Requirement: Opt-in desktop notifications
The web app SHALL show notifications as desktop notifications only after the user turns them on
from the sidebar and the browser grants permission, and only while the window is hidden or
unfocused. Clicking a notification SHALL focus the window and open the message or conversation.

#### Scenario: Turn on
- **WHEN** the user clicks the bell in the sidebar footer and grants permission
- **THEN** the bell shows notifications are on and stays on after a reload

#### Scenario: Window in front
- **WHEN** a notification arrives while the window is focused
- **THEN** no desktop notification is shown

#### Scenario: Click
- **WHEN** the user clicks a new-mail notification
- **THEN** the window focuses and the reader shows that message
