## ADDED Requirements

### Requirement: Dictate the message
The compose dialog SHALL offer a microphone button when the browser supports speech
recognition. While it listens, recognised text SHALL be inserted at the cursor of the message
body, with a separating space and a capital letter at the start of a sentence; pressing the
button again, sending or closing SHALL stop listening.

#### Scenario: Dictate into a reply
- **WHEN** the user replies, presses the microphone and says "sounds good see you Thursday"
- **THEN** "Sounds good see you Thursday" appears above the quoted message

#### Scenario: Continue a sentence
- **WHEN** the body is "Hi Jane," and the user dictates "thanks for the update"
- **THEN** the body becomes "Hi Jane, thanks for the update"

#### Scenario: Microphone blocked
- **WHEN** the browser denies microphone access
- **THEN** the notice "Microphone access is blocked" is shown and listening stops

#### Scenario: Unsupported browser
- **WHEN** the browser has no speech recognition
- **THEN** no microphone button is shown
