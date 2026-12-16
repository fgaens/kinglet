## ADDED Requirements

### Requirement: Rules in Settings
The Automation block SHALL list the rules with their name, level and accounts, and SHALL let the
user add, edit and delete them. The editor SHALL have the name, the prompt with a count of the
characters used out of 2,000, the accounts (all or a choice) and the level, with one line saying
what each level allows and one saying that a rule never sends mail. Deleting SHALL ask for
confirmation. Each rule SHALL offer "Run…", which asks for the folders and a start date, 30 days ago
by default, and opens the rule's conversation once the run has started. While folders are loading
the dialog SHALL say so and SHALL stay open, so it can show why a run did not start. Without an
available agent, Run SHALL be disabled and say why.

#### Scenario: Add a rule
- **WHEN** the user adds "Newsletters" with a prompt, all accounts and Clean up
- **THEN** the list shows "Newsletters · Clean up · All accounts"

#### Scenario: Run on chosen folders
- **WHEN** the user presses Run… on a rule that covers only iCloud
- **THEN** the dialog offers only iCloud folders, and starting it opens the conversation "Newsletters"

#### Scenario: Closing while loading
- **WHEN** the user presses Esc while the folders of a run load and loading then fails
- **THEN** the dialog is still open and says why the run did not start

#### Scenario: Save fails
- **WHEN** the server refuses the rule
- **THEN** the editor shows the error and keeps what the user typed

#### Scenario: No agent
- **WHEN** no agent is signed in
- **THEN** Run… is disabled and says an agent is needed
