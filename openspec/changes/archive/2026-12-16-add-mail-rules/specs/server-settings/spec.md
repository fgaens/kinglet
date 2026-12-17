## ADDED Requirements

### Requirement: Rules setting
The settings SHALL hold `assistant.rules`, a list of at most 20 rules that is empty by default. Each
rule SHALL have an id, a name of 1 to 80 characters that no other rule has, ignoring case, a prompt
of 1 to 2,000 characters, the ids of the accounts it covers, where an empty list means all accounts,
and a level `read`, `triage` or `cleanup`. A patch SHALL replace the whole list and SHALL be refused
as a whole when one rule is invalid. Ids of accounts that no longer exist SHALL be ignored, and a
rule that only lists such accounts SHALL cover no account.

#### Scenario: Default
- **WHEN** no settings file exists
- **THEN** `settings.get` returns `assistant.rules` as an empty list

#### Scenario: Saved
- **WHEN** the client saves a rule "Newsletters" with level `cleanup`
- **THEN** the file holds it and the instructions, writing style and switches keep their values

#### Scenario: Same name
- **WHEN** "Newsletters" exists and the client saves a list with a second rule "newsletters"
- **THEN** the update fails and the stored rules do not change

#### Scenario: Account removed
- **WHEN** a rule covers only the Gmail account and the user removes that account
- **THEN** the rule covers no account, and not all of them
