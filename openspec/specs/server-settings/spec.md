# server-settings Specification

## Purpose
Defines how the Kinglet server stores user settings, which defaults apply, and how clients read,
change and follow them.

## Requirements

### Requirement: Settings file
The server SHALL keep its settings in `userdata/settings.json` under the Kinglet home and store only
values that differ from the defaults. Writes SHALL replace the file atomically. A missing, corrupt
or invalid file SHALL yield the defaults.

#### Scenario: Defaults
- **WHEN** no settings file exists
- **THEN** `settings.get` returns `screener.enabled` false and `screener.moveScreenedOut` false

#### Scenario: Only non-default values
- **WHEN** the user turns the Screener on
- **THEN** the file holds `{"screener":{"enabled":true}}`

#### Scenario: Back to default
- **WHEN** the user turns the Screener off again
- **THEN** the file holds `{}`

#### Scenario: Corrupt file
- **WHEN** the file holds `not json` at startup
- **THEN** the server starts with the defaults and the next update rewrites the file

### Requirement: Settings RPCs
The server SHALL expose `settings.get`, `settings.update` with a partial patch that returns the
merged settings, and `settings.events`, a stream of the settings after each change.

#### Scenario: Patch keeps other values
- **WHEN** `moveScreenedOut` is on and the client sends the patch `{"screener":{"enabled":true}}`
- **THEN** both values are on

#### Scenario: Events
- **WHEN** a client listens to `settings.events` and another client turns the Screener on
- **THEN** the listener receives settings with `screener.enabled` true

### Requirement: Notification settings
The settings SHALL hold `notifications.newMail`, one of `imbox`, `selected` and `smart` with
default `imbox`, and `notifications.assistant` with the switches `finished`, `approval`, `question`
and `failed`, each on by default. A patch SHALL be able to change a single assistant switch.

#### Scenario: Defaults
- **WHEN** no settings file exists
- **THEN** `settings.get` returns `notifications.newMail` `imbox` and all assistant switches on

#### Scenario: One switch
- **WHEN** the client sends the patch `{"notifications":{"assistant":{"finished":false}}}`
- **THEN** only `finished` is off and the file holds
  `{"notifications":{"assistant":{"finished":false}}}`

### Requirement: Assistant settings
The settings SHALL hold `assistant.instructions`, a text of at most 4000 characters that is empty
by default. A patch with a longer text SHALL be refused and change nothing.

#### Scenario: Default
- **WHEN** no settings file exists
- **THEN** `settings.get` returns `assistant.instructions` as an empty text

#### Scenario: Saved
- **WHEN** the client sends the patch `{"assistant":{"instructions":"Answer in Dutch."}}`
- **THEN** the file holds `{"assistant":{"instructions":"Answer in Dutch."}}` and the other
  settings keep their values

#### Scenario: Cleared
- **WHEN** the client sends the patch `{"assistant":{"instructions":""}}` after that
- **THEN** the file holds `{}`

#### Scenario: Too long
- **WHEN** the client sends instructions of 4001 characters
- **THEN** the update fails and the stored instructions do not change

### Requirement: Writing style setting
The settings SHALL hold `assistant.writingStyle`, a text of at most 2000 characters that is empty
by default. A patch with a longer text SHALL be refused and change nothing, and a patch of the
style SHALL keep the instructions.

#### Scenario: Default
- **WHEN** no settings file exists
- **THEN** `settings.get` returns `assistant.writingStyle` as an empty text

#### Scenario: Saved next to the instructions
- **WHEN** the instructions are "Answer in Dutch." and the client sends the patch
  `{"assistant":{"writingStyle":"- Short"}}`
- **THEN** the file holds
  `{"assistant":{"instructions":"Answer in Dutch.","writingStyle":"- Short"}}`

#### Scenario: Too long
- **WHEN** the client sends a style of 2001 characters
- **THEN** the update fails and the stored style does not change

### Requirement: Automation settings
The settings SHALL hold the switches `assistant.autoTriage` and `assistant.autoDraft`, both off by
default. A patch of one switch SHALL keep the other switch, the instructions and the writing style.

#### Scenario: Defaults
- **WHEN** no settings file exists
- **THEN** `settings.get` returns `assistant.autoTriage` false and `assistant.autoDraft` false

#### Scenario: One switch
- **WHEN** the instructions are "Answer in Dutch." and the client sends the patch
  `{"assistant":{"autoTriage":true}}`
- **THEN** the file holds `{"assistant":{"instructions":"Answer in Dutch.","autoTriage":true}}`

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

### Requirement: Rules on new mail setting
Each rule in `assistant.rules` SHALL have a switch `onNewMail` that is off by default, also for rules
saved before it existed.

#### Scenario: Existing rule
- **WHEN** the settings file holds a rule without `onNewMail`
- **THEN** `settings.get` returns it with `onNewMail` false
