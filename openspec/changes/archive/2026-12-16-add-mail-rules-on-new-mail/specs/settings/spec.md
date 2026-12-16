## ADDED Requirements

### Requirement: Run on new mail switch
The rule editor SHALL have a switch "Run on new mail" that is disabled, with the reason, while
automatic triage is off. The Rules list SHALL mark the rules that run on new mail, and while
automatic triage is off SHALL say that they do not run. The Automation block SHALL say that mail that
arrives while automation is paused is handled afterwards.

#### Scenario: Switch on
- **WHEN** automatic triage is on and the user switches on "Run on new mail" for "Newsletters"
- **THEN** the list shows "Newsletters · Clean up · All accounts · New mail"

#### Scenario: Triage switched off later
- **WHEN** the user then turns automatic triage off
- **THEN** the list says that "Newsletters" does not run on new mail until triage is on, and the rule
  keeps its setting
