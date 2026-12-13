# mail-triage Specification

## Purpose
Lets an agent label the newest inbox messages by category so the user can filter the message list by
them.

## Requirements

### Requirement: Triage run
The system SHALL triage the newest untriaged Imbox messages (at most 40 per run) with one turn of
the chosen agent, giving it only each message's id, sender, subject, date and snippet and no
tools. Mail from senders in The Feed or Paper Trail SHALL NOT be triaged. It SHALL store for each
message one category out of `reply`, `action`, `read`, `updates` and `promotions`, a reason of at
most 120 characters, the provider and the time. Only one run SHALL execute at a time.

#### Scenario: Labels stored
- **WHEN** the user runs triage and the agent answers with a JSON array labelling two of the
  inbox messages
- **THEN** both labels are stored, `triage.list` returns them and a `TriageChanged` event is
  published

#### Scenario: Nothing to triage
- **WHEN** every inbox message already has a label
- **THEN** no agent turn starts and the run reports zero triaged messages

#### Scenario: Feed mail is skipped
- **WHEN** the only untriaged inbox message comes from a sender in The Feed
- **THEN** no agent turn starts and the run reports zero triaged messages

#### Scenario: Unusable answer
- **WHEN** the agent's answer holds no valid label
- **THEN** the run fails with a triage error and nothing is stored

### Requirement: Answer validation
The system SHALL ignore labels whose message id was not in the batch or whose category is
unknown, and SHALL truncate longer reasons.

#### Scenario: Foreign id
- **WHEN** the answer labels an id that was not sent
- **THEN** that label is ignored and the valid ones are stored

### Requirement: Triage in the message list
The message list SHALL show the label of each triaged message, and in the Imbox offer filter chips
per category with a count and a Triage button that runs triage with the first available agent.
Messages labelled `reply` that are not in Reply later SHALL offer a one-click "Add to Reply later",
and while the "Needs reply" chip is active the bar SHALL offer "Add all to Reply later" for the
loaded `reply` messages not yet in the pile. Triage SHALL never add to Reply later by itself.

#### Scenario: Filter by label
- **WHEN** the user picks the "Needs reply" chip
- **THEN** the list shows only loaded messages labelled `reply`

#### Scenario: Add all
- **WHEN** three loaded messages are labelled `reply`, one of them already in Reply later, and the
  user chooses "Add all to Reply later"
- **THEN** the other two conversations are added and the notice says "Added 2 to Reply later"

#### Scenario: Labels do not add
- **WHEN** triage labels a message `reply`
- **THEN** the Reply later pile is unchanged
