## MODIFIED Requirements

### Requirement: New mail notifications
The system SHALL decide once per arrival whether to notify, and SHALL record that decision before
it streams the notification, so that no arrival is announced more than once, also across restarts.
Notifications are at most once: a decision lost in a crash SHALL NOT be repeated. It SHALL decide
when the arrival is released, from the message's state at that moment. An arrival stored more than
5 minutes before the decision SHALL NOT be notified, nor an arrival recorded by the first sync of
its inbox after the host started, so mail that came in while the host was stopped is not replayed. Mail that is no longer in its inbox, snoozed or
read at that moment SHALL NOT be notified. When arrivals share a Message-ID, only the first SHALL
be notified, also when they are decided separately within 5 minutes. For other messages it SHALL decide in this order: messages of a muted
conversation SHALL NOT be notified; while the Screener is on, messages from pending or denied
senders SHALL NOT be notified; messages of a watched conversation SHALL be notified; messages from a
sender whose preference is `never` SHALL NOT be notified; messages from a sender whose preference is
`always` SHALL be notified whatever their destination; messages from senders whose destination is
not the Inbox SHALL NOT be notified; other messages SHALL follow the new-mail policy: `imbox`
notifies, `selected` does not, `smart` asks triage. Messages that are not arrivals, such as older
history and messages present before an account was added, SHALL NOT be notified. Arrivals decided
together SHALL be notified together.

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

#### Scenario: Archived by a rule before release
- **WHEN** automatic triage is on, the policy is `imbox` and a rule on new mail archives a new
  newsletter within 60 seconds
- **THEN** no notification is streamed

#### Scenario: Always, but archived
- **WHEN** `news@example.org` has preference `always` and a rule archives its new message before
  release
- **THEN** no notification is streamed

#### Scenario: Same mail to two accounts
- **WHEN** a mailing list message with one Message-ID arrives in the iCloud and the Gmail inbox and
  both are released, together or within 5 minutes of each other
- **THEN** one notification is streamed

#### Scenario: Stale after a restart
- **WHEN** a message was stored, the host stopped before its alert was decided and starts 10
  minutes later
- **THEN** the message is listed and no notification is streamed

#### Scenario: Mail while stopped
- **WHEN** the host stopped at 18:00, ten unread messages arrived overnight and it starts at 08:00
- **THEN** the messages are listed and no notification is streamed, and a message that arrives
  after the first sync is notified

#### Scenario: Restart after the decision
- **WHEN** a message was notified and the server restarts
- **THEN** it is not notified again

#### Scenario: Two windows
- **WHEN** the host's window and a paired browser are both connected and one message is released
- **THEN** each receives the same single `NewMail` notification for it

### Requirement: Smart new-mail notifications
Under policy `smart` the system SHALL label new Inbox messages that would otherwise follow the
policy with triage, reusing stored labels and the labels of the automatic triage turn that
processed the arrival, and triaging the rest in one turn of the first available agent, storing
those labels like a triage run. It SHALL notify messages labelled `reply` or `action` with the
label's reason, SHALL NOT notify messages with another label, and SHALL notify messages that have
no label 60 seconds after the host stored them, when no agent is available or when triage fails.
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

#### Scenario: Labelled, then trashed
- **WHEN** automatic triage is on, a new message is labelled `action` and its rule on new mail
  moves it to Trash before release
- **THEN** no notification is streamed
