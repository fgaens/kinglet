# settings Specification

## Purpose
Defines the Settings overlay of the Kinglet client: how it is opened and closed, its section
navigation, and what each section shows.

## Requirements

### Requirement: Settings overlay
The client SHALL show a Settings overlay over the mail view when the URL hash is
`#/settings/<section>`, with a navigation list of sections on the left and the selected section on
the right. `#/settings` and unknown sections SHALL show the first section. Pressing Esc, the close
button or the browser's Back SHALL close the overlay and return to the mail view as it was.

#### Scenario: Deep link
- **WHEN** the client loads with the hash `#/settings/about`
- **THEN** the Settings overlay is open with About selected

#### Scenario: Unknown section
- **WHEN** the hash is `#/settings/unknown`
- **THEN** the Settings overlay shows About

#### Scenario: Close with Esc
- **WHEN** the overlay is open and the user presses Esc
- **THEN** the overlay closes, the hash is cleared and the previously selected message is still
  shown

#### Scenario: Phone width
- **WHEN** the window is 390px wide and Settings is open
- **THEN** the overlay fills the window without horizontal scroll

### Requirement: Settings entry points
The client SHALL open Settings from a gear button in the sidebar footer next to the notification
toggle, and from the `,` key when focus is not in a text field or dialog.

#### Scenario: Gear button
- **WHEN** the user clicks the gear button in the sidebar footer
- **THEN** the hash becomes `#/settings/about` and the overlay opens

#### Scenario: Keyboard shortcut
- **WHEN** the user presses `,` in the message list
- **THEN** the Settings overlay opens

#### Scenario: Typing a comma
- **WHEN** the user types `,` in the compose body
- **THEN** the comma is inserted and Settings does not open

### Requirement: About section
The About section SHALL show the app version and the data folder reported by the server, a way to
copy the data folder path, and links to the GitHub repository and the license.

#### Scenario: Version and data folder
- **WHEN** the server reports version `0.1.0` and data folder `/Users/jane/.kinglet`
- **THEN** About shows `0.1.0` and `/Users/jane/.kinglet`

#### Scenario: Links
- **WHEN** the user opens About
- **THEN** it links to `https://github.com/fgaens/kinglet` and to the repository's MIT license
