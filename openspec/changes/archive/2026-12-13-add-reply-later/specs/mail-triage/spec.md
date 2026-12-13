## MODIFIED Requirements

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
