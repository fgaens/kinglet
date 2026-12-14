## MODIFIED Requirements

### Requirement: Settings overlay
The client SHALL show a Settings overlay over the mail view when the URL hash is
`#/settings/<section>`, with a navigation list of sections on the left and the selected section on
the right. The sections SHALL be Accounts, Screener, Destinations, Notifications, Assistant and
About, in that order. `#/settings` and unknown sections SHALL show the first section. Pressing Esc, the close
button or the browser's Back SHALL close the overlay and return to the mail view as it was.

#### Scenario: Deep link
- **WHEN** the client loads with the hash `#/settings/about`
- **THEN** the Settings overlay is open with About selected

#### Scenario: Destinations link
- **WHEN** the client loads with the hash `#/settings/destinations`
- **THEN** the Settings overlay is open with Destinations selected

#### Scenario: Notifications link
- **WHEN** the client loads with the hash `#/settings/notifications`
- **THEN** the Settings overlay is open with Notifications selected

#### Scenario: Assistant link
- **WHEN** the client loads with the hash `#/settings/assistant`
- **THEN** the Settings overlay is open with Assistant selected

#### Scenario: Unknown section
- **WHEN** the hash is `#/settings/unknown`
- **THEN** the Settings overlay shows Accounts

#### Scenario: Close with Esc
- **WHEN** the overlay is open and the user presses Esc
- **THEN** the overlay closes, the hash is cleared and the previously selected message is still
  shown

#### Scenario: Phone width
- **WHEN** the window is 390px wide and Settings is open
- **THEN** the overlay fills the window without horizontal scroll

## ADDED Requirements

### Requirement: Assistant section
Settings SHALL have an Assistant section with a text field for the standing instructions, a note
that they are added to every assistant conversation, triage run, reply draft and sender suggestion,
a count of the characters used out of 4000, and a Save button that is enabled only while the text
differs from the saved instructions. The field SHALL not accept more than 4000 characters. After a
save the section SHALL say that the instructions were saved; a failed save SHALL show the error and
keep the typed text.

#### Scenario: Save
- **WHEN** the user types "Answer in Dutch." and presses Save
- **THEN** `assistant.instructions` is "Answer in Dutch.", the section says "Saved" and Save is
  disabled

#### Scenario: Nothing to save
- **WHEN** the field shows the saved instructions
- **THEN** Save is disabled

#### Scenario: Count
- **WHEN** the field holds 16 characters
- **THEN** the section shows "16 / 4000"

#### Scenario: Save fails
- **WHEN** the server refuses the update
- **THEN** the section shows the error and the field keeps the typed text
