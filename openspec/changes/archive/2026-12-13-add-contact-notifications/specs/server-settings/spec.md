## ADDED Requirements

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
