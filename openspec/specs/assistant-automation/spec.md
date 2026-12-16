# assistant-automation Specification

## Purpose
Defines what the assistant does unasked when mail arrives (triage and reply drafts), which mail
it covers and when it pauses to protect the user's agent subscription.

## Requirements

### Requirement: Automatic triage of new mail
While `assistant.autoTriage` is on, the server SHALL triage unread mail that newly arrived in an
inbox, in turns of the first available agent with at most 40 messages each, oldest first, storing the
labels like a triage run. It SHALL only label mail from senders with destination Inbox that is not
hidden by the Screener and not in a muted conversation. Mail SHALL count as newly arrived until it
was handled, also when the server was not running, the usage guard paused or no agent was available
when it arrived, for at most 7 days. A triage turn that fails, for example on an agent error, a
crash, the network, a usage limit or the 3-minute timeout, SHALL leave its mail newly arrived for the
next check; after 3 failed turns for the same mail the server SHALL move past it. A turn that
completes with an unusable answer SHALL NOT be repeated. Mail that automation already handled SHALL
NOT count as newly arrived again when it comes back to the inbox, recognised by its Message-ID for 30
days. It SHALL NOT triage mail that was already in the inbox or on the mail server when the switch
was turned on, or when the account was added. When the mail server renumbers the inbox during a
triage turn, mail that arrives afterwards SHALL still count as newly arrived.

#### Scenario: New mail is labelled
- **WHEN** automatic triage is on and "Lunch on Friday?" arrives unread from an Inbox sender
- **THEN** one agent turn runs and the message gets the label the agent answered

#### Scenario: Off by default
- **WHEN** no setting was changed and new mail arrives
- **THEN** no agent turn starts

#### Scenario: Feed mail is skipped
- **WHEN** automatic triage is on, no rule runs on new mail and the only new message comes from a
  sender in The Feed
- **THEN** no agent turn starts

#### Scenario: Older mail is left alone
- **WHEN** the inbox holds 20 untriaged messages and the user turns automatic triage on
- **THEN** no agent turn starts until new mail arrives, and then only the new mail is triaged

#### Scenario: Arrived while closed
- **WHEN** Kinglet was closed for a night, 50 unread messages arrived and the user opens it
- **THEN** they are triaged in two turns, the 40 oldest first

#### Scenario: Closed for longer
- **WHEN** Kinglet was closed for 10 days
- **THEN** unread mail of the last 7 days is triaged and older mail is left alone

#### Scenario: Read in the meantime
- **WHEN** a message that arrived while Kinglet was closed was read on the user's phone
- **THEN** it is not triaged and no rule runs on it

#### Scenario: The turn fails
- **WHEN** the triage turn for "Lunch on Friday?" fails because the agent reached its usage limit
- **THEN** the next check triages the message again

#### Scenario: The turn keeps failing
- **WHEN** the triage turn for a message fails 3 times
- **THEN** the message is left untriaged and the next new mail is triaged on its own

#### Scenario: Back in the Inbox
- **WHEN** a rule archived "This week in news" and the user moves it back to the Inbox
- **THEN** no agent turn starts and the rule does not run on it again

#### Scenario: Not synced when switched on
- **WHEN** mail reached the server while automatic triage was off, Kinglet has not synced it yet and
  the user turns automatic triage on
- **THEN** that mail is not triaged, and mail that arrives afterwards is

#### Scenario: Renumbered during a turn
- **WHEN** the mail server renumbers the inbox while a triage turn runs
- **THEN** mail that arrives after the turn is triaged

### Requirement: Automatic reply drafts
While `assistant.autoTriage` and `assistant.autoDraft` are both on, the server SHALL add the
conversation of each newly arrived message labelled `reply` to Reply Later and queue an AI reply
draft for it with the agent that triaged it, at most 10 per check, the newest when a check catches
up on more than one turn of mail. It SHALL leave a conversation
with a pending draft alone, and SHALL NOT draft for a message that a rule runs on. A draft SHALL only
prefill the composer; nothing SHALL be sent.

#### Scenario: Draft ready
- **WHEN** both switches are on and new mail "Lunch on Friday?" is labelled `reply`
- **THEN** the conversation is in Reply Later with a ready draft and no mail was sent

#### Scenario: Other labels
- **WHEN** new mail is labelled `updates`
- **THEN** it is not added to Reply Later

#### Scenario: Drafting needs triage
- **WHEN** `autoDraft` is on and `autoTriage` is off and new mail arrives
- **THEN** no agent turn starts

#### Scenario: A rule handles it
- **WHEN** new mail is labelled `reply` and a rule runs on it
- **THEN** no draft is queued, and it is only in Reply Later when the rule puts it there

#### Scenario: Catching up on many questions
- **WHEN** Kinglet opens after 50 messages that need a reply arrived
- **THEN** two triage turns run and only the 10 newest get a draft

### Requirement: Usage guard
Before it triages, drafts or runs a rule on new mail, the server SHALL check the usage windows of the
agent it is about to use and SHALL hold the newly arrived mail back while a window is at 90% or more,
or is more than 10 percentage points ahead of its pace. Unknown or unavailable usage SHALL NOT pause
automation. The server SHALL check again at least every 10 minutes while mail is held back; the
manual triage run covers it meanwhile. The server SHALL repeat the check before each automatic reply
draft and each rule run on new mail starts; a draft that is skipped SHALL leave its conversation in
Reply later without a draft, and a rule run SHALL wait. Drafts the user asks for and rule runs the
user starts SHALL NOT be held back: a run the user starts or a message the user types SHALL start
before runs on new mail that wait for the guard, which keep their order. Runs that wait for the guard
SHALL start once usage allows, also when automatic triage was turned off in the meantime.

#### Scenario: Limit almost reached
- **WHEN** the agent's weekly window is at 92% and new mail arrives
- **THEN** no agent turn starts and the mail stays untriaged

#### Scenario: Limit reached between drafts
- **WHEN** two new messages are labelled reply and the first draft takes the weekly window to 92%
- **THEN** the second conversation is in Reply later without a draft and no second draft turn starts

#### Scenario: Ahead of pace
- **WHEN** a 5-hour window is 65% used with half of it elapsed and new mail arrives
- **THEN** no agent turn starts

#### Scenario: Usage unknown
- **WHEN** the agent reports no usage windows and new mail arrives
- **THEN** the mail is triaged

#### Scenario: The window resets
- **WHEN** mail was held back at 92% and the window resets an hour later
- **THEN** that mail is triaged within 10 minutes of the reset

#### Scenario: The user starts a run
- **WHEN** a run of "Newsletters" on new mail waits for the guard and the user starts "Newsletters" on
  the Archive
- **THEN** the run on the Archive starts first, and the run on new mail keeps waiting

#### Scenario: Triage turned off
- **WHEN** a run on new mail waits for the guard, the user turns automatic triage off and the window
  resets
- **THEN** the run starts within 10 minutes of the reset

### Requirement: One triage turn per message
When smart notifications, automatic triage and rules on new mail need the agent's answer about the
same new message, the server SHALL run one triage turn for it and reuse its label and its rule.

#### Scenario: Smart policy and automation
- **WHEN** the notification policy is `smart`, automatic triage is on and one message arrives
- **THEN** exactly one triage turn runs

#### Scenario: Smart policy and a rule
- **WHEN** the policy is `smart`, a rule runs on new mail and one message it applies to arrives
- **THEN** exactly one triage turn runs, and the rule runs on the message
