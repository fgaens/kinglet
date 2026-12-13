## MODIFIED Requirements

### Requirement: Settings overlay
The client SHALL show a Settings overlay over the mail view when the URL hash is
`#/settings/<section>`, with a navigation list of sections on the left and the selected section on
the right. The sections SHALL be Accounts, Screener, Destinations and About, in that order.
`#/settings` and unknown sections SHALL show the first section. Pressing Esc, the close button or
the browser's Back SHALL close the overlay and return to the mail view as it was.

#### Scenario: Deep link
- **WHEN** the client loads with the hash `#/settings/about`
- **THEN** the Settings overlay is open with About selected

#### Scenario: Destinations link
- **WHEN** the client loads with the hash `#/settings/destinations`
- **THEN** the Settings overlay is open with Destinations selected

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
