## ADDED Requirements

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
