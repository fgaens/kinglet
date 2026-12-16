## ADDED Requirements

### Requirement: Rules on new mail setting
Each rule in `assistant.rules` SHALL have a switch `onNewMail` that is off by default, also for rules
saved before it existed.

#### Scenario: Existing rule
- **WHEN** the settings file holds a rule without `onNewMail`
- **THEN** `settings.get` returns it with `onNewMail` false
