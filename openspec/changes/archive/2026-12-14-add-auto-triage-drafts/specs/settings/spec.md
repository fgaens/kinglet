## ADDED Requirements

### Requirement: Automation block
The Assistant section SHALL start with an Automation block holding a switch "Triage new mail
automatically" and a switch "Draft replies automatically", a note that both use the agent's tokens
whenever mail arrives and that drafts are never sent, and the rule that pauses them. The draft
switch SHALL be disabled while automatic triage is off. While a switch is on and no agent is
available the block SHALL say that automation waits for an agent, and while the first available
agent's usage pauses automation the block SHALL say that it is paused and why.

#### Scenario: Turn on triage
- **WHEN** the user switches on "Triage new mail automatically"
- **THEN** `assistant.autoTriage` is on and the draft switch becomes available

#### Scenario: Drafts need triage
- **WHEN** automatic triage is off
- **THEN** "Draft replies automatically" is disabled

#### Scenario: Paused
- **WHEN** automatic triage is on and the agent's weekly window is at 92%
- **THEN** the block says "Paused: Weekly limit is 92% used"

#### Scenario: No agent
- **WHEN** automatic triage is on and no agent is signed in
- **THEN** the block says automation waits until an agent is signed in
