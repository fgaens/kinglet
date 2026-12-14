# assistant-automation Specification

## Purpose
Defines what the assistant does unasked when mail arrives (triage and reply drafts), which mail
it covers and when it pauses to protect the user's agent subscription.

## Requirements

### Requirement: Automatic triage of new mail
While `assistant.autoTriage` is on, the server SHALL triage unread mail that newly arrived in an
inbox, in one turn of the first available agent per check, storing the labels like a triage run.
It SHALL only triage mail from senders with destination Imbox that is not hidden by the Screener
and not in a muted conversation, at most the 40 newest arrivals per check, and SHALL NOT triage
mail that was already in the inbox when the switch was turned on or when the server started.
Without an available agent it SHALL do nothing.

#### Scenario: New mail is labelled
- **WHEN** automatic triage is on and "Lunch on Friday?" arrives unread from an Imbox sender
- **THEN** one agent turn runs and the message gets the label the agent answered

#### Scenario: Off by default
- **WHEN** no setting was changed and new mail arrives
- **THEN** no agent turn starts

#### Scenario: Feed mail is skipped
- **WHEN** automatic triage is on and the only new message comes from a sender in The Feed
- **THEN** no agent turn starts

#### Scenario: Older mail is left alone
- **WHEN** the inbox holds 20 untriaged messages and the user turns automatic triage on
- **THEN** no agent turn starts until new mail arrives, and then only the new mail is triaged

### Requirement: Automatic reply drafts
While `assistant.autoTriage` and `assistant.autoDraft` are both on, the server SHALL add the
conversation of each newly arrived message labelled `reply` to Reply Later and queue an AI reply
draft for it with the agent that triaged it, at most 10 per check. It SHALL leave a conversation
with a pending draft alone. A draft SHALL only prefill the composer; nothing SHALL be sent.

#### Scenario: Draft ready
- **WHEN** both switches are on and new mail "Lunch on Friday?" is labelled `reply`
- **THEN** the conversation is in Reply Later with a ready draft and no mail was sent

#### Scenario: Other labels
- **WHEN** new mail is labelled `updates`
- **THEN** it is not added to Reply Later

#### Scenario: Drafting needs triage
- **WHEN** `autoDraft` is on and `autoTriage` is off and new mail arrives
- **THEN** no agent turn starts

### Requirement: Usage guard
Before it triages or drafts, the server SHALL check the usage windows of the agent it is about to
use and SHALL skip the newly arrived mail when a window is at 90% or more, or is more than 10
percentage points ahead of its pace. Unknown or unavailable usage SHALL NOT pause automation.
Skipped mail SHALL stay untriaged; the manual triage run still covers it. The server SHALL repeat
the check before each automatic reply draft starts; a draft that is skipped SHALL leave its
conversation in Reply later without a draft. Drafts the user asks for SHALL NOT be held back.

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

### Requirement: One triage turn per message
When smart notifications and automatic triage both need the label of the same new message, the
server SHALL run one triage turn for it and reuse its label.

#### Scenario: Smart policy and automation
- **WHEN** the notification policy is `smart`, automatic triage is on and one message arrives
- **THEN** exactly one triage turn runs
