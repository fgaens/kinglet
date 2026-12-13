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
