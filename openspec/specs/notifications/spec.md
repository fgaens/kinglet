# notifications Specification

## Purpose
Tells the user about new mail and about assistant conversations that finish or need input, through
desktop notifications they opt into.

## Requirements

### Requirement: New mail notifications
The system SHALL decide per message that arrives in an inbox unread whether to notify, in this
order: messages of a muted conversation SHALL NOT be notified; while the Screener is on, messages
from pending or denied senders SHALL NOT be notified; messages of a watched conversation SHALL be
notified; messages from a sender whose preference is `never` SHALL NOT be notified; messages from
a sender whose preference is `always` SHALL be notified whatever their destination; messages from
senders outside the Inbox SHALL NOT be notified; other messages SHALL follow the new-mail policy:
`imbox` notifies, `selected` does not, `smart` asks triage. Messages loaded as older history and
messages present before an account was added SHALL NOT be notified.

#### Scenario: New message
- **WHEN** the policy is `imbox` and an unread message from "Jane Doe" with subject "Lunch" arrives
  in an inbox
- **THEN** a notification "Jane Doe" with body "Lunch" is streamed

#### Scenario: Muted conversation
- **WHEN** a reply to a muted conversation arrives, even when the conversation is watched
- **THEN** no notification is streamed

#### Scenario: Screened sender
- **WHEN** the Screener is on and a first message from a new sender with preference `always`
  arrives
- **THEN** no notification is streamed

#### Scenario: Feed and Paper Trail
- **WHEN** a message arrives from a sender in The Feed or Paper Trail with preference `default`
- **THEN** no notification is streamed

#### Scenario: Always from The Feed
- **WHEN** `news@example.org` is in The Feed with preference `always` and sends a message
- **THEN** a notification is streamed

#### Scenario: Never
- **WHEN** `jane@example.com` is in the Inbox with preference `never` and sends a message
- **THEN** no notification is streamed

#### Scenario: Selected
- **WHEN** the policy is `selected` and an Inbox sender with preference `default` sends a message
- **THEN** no notification is streamed

#### Scenario: Several messages at once
- **WHEN** five new messages arrive in one sync
- **THEN** one notification "5 new messages" is shown

#### Scenario: New account
- **WHEN** the user adds an account whose inbox already holds unread mail
- **THEN** no notification is streamed for that mail

### Requirement: Assistant notifications
The system SHALL notify when an assistant conversation finishes a turn, starts waiting for an
approval, asks a question, or fails, each only while its type is switched on in the server
settings. A rule run on new mail SHALL only notify when it fails. A failed rule run SHALL notify,
named after its rule, also when the next waiting run of that rule starts right away.

#### Scenario: Reply finished
- **WHEN** a Claude turn in "Summarize unread" completes
- **THEN** a notification "Summarize unread" with body "Claude replied" is streamed

#### Scenario: Approval needed
- **WHEN** a conversation starts waiting for an approval
- **THEN** a notification with body "Claude needs your approval" is streamed

#### Scenario: Type switched off
- **WHEN** `notifications.assistant.finished` is off and a Claude turn completes
- **THEN** no notification is streamed

#### Scenario: Rule on new mail
- **WHEN** "Newsletters" finishes a run on a newsletter that just arrived
- **THEN** no notification is streamed

#### Scenario: Failed while another run waits
- **WHEN** a run of "Newsletters" fails while another run of it waits
- **THEN** a "Newsletters" notification says it failed, and the waiting run starts

### Requirement: Opt-in desktop notifications
The web app SHALL show notifications as desktop notifications only after the user turns them on
from the sidebar bell or from Settings → Notifications and the browser grants permission, and only
while the window is hidden or unfocused. The switch SHALL be stored per device. Clicking a
notification SHALL focus the window and open the message or conversation.

#### Scenario: Turn on
- **WHEN** the user clicks the bell in the sidebar footer and grants permission
- **THEN** the bell and the Settings switch show notifications are on and stay on after a reload

#### Scenario: Earlier choice
- **WHEN** notifications were turned on from the bell before this change
- **THEN** the Settings switch shows them on

#### Scenario: Window in front
- **WHEN** a notification arrives while the window is focused
- **THEN** no desktop notification is shown

#### Scenario: Click
- **WHEN** the user clicks a new-mail notification
- **THEN** the window focuses and the reader shows that message

### Requirement: Sender notification preference
The system SHALL keep at most one notification preference per normalized sender address across
all accounts: `default`, `always` or `never`, with `default` when none is set. The user SHALL be
able to set it from the reader for the current message's sender, from the Destinations sender list
and remove it from Settings → Notifications. Setting it SHALL NOT change the sender's decision or
destination.

#### Scenario: From the reader
- **WHEN** a message from `Jane@Example.com` is open and the user picks "Always" under "Notify me
  about mail from Jane Doe"
- **THEN** `jane@example.com` has preference `always` and is listed in Settings → Notifications

#### Scenario: Remove
- **WHEN** the user removes `jane@example.com` from the Settings list
- **THEN** its preference is `default` and it is no longer listed

### Requirement: Notify about replies
The user SHALL be able to turn on "Notify me about replies" for the conversation of a message, kept
per account by the Message-IDs it knows (the message's own, In-Reply-To and References) and
extended with every new inbox message that refers to them. Turning it off SHALL remove the
conversation. Accounts that are removed SHALL lose their watched conversations.

#### Scenario: Reply from a silenced sender
- **WHEN** the policy is `selected`, the user watches "Offsite plans" and a reply from a sender with
  preference `never` arrives
- **THEN** a notification is streamed for the reply

#### Scenario: Turn off
- **WHEN** the user turns "Notify me about replies" off and another reply arrives under policy
  `selected`
- **THEN** no notification is streamed

### Requirement: Smart new-mail notifications
Under policy `smart` the system SHALL label new Inbox messages that would otherwise follow the
policy with triage, reusing stored labels and triaging the rest in one turn of the first available
agent, storing those labels like a triage run. It SHALL notify messages labelled `reply` or
`action` with the label's reason, SHALL NOT notify messages with another label, and SHALL notify
messages that have no label after 60 seconds, when no agent is available or when triage fails.
Other notifications of the same sync SHALL NOT wait for triage.

#### Scenario: Needs a reply
- **WHEN** the policy is `smart` and the agent labels a new message "Lunch" `reply` with reason
  "Asks when you are free"
- **THEN** a notification "Jane Doe" with body "Lunch" and "Asks when you are free" is streamed and
  the label is stored

#### Scenario: Promotion
- **WHEN** the agent labels a new message `promotions`
- **THEN** no notification is streamed

#### Scenario: Stored label
- **WHEN** a new message already has a stored label `action`
- **THEN** no agent turn starts and a notification is streamed

#### Scenario: Agent too slow
- **WHEN** the agent does not answer within 60 seconds
- **THEN** the message is notified without a reason

#### Scenario: Triage fails
- **WHEN** the agent's answer holds no valid label or no agent is available
- **THEN** the message is notified without a reason
