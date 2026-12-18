## MODIFIED Requirements

### Requirement: Settings overlay
The client SHALL show a Settings overlay over the mail view when the URL hash is
`#/settings/<section>`, with a navigation list of sections on the left and the selected section on
the right. The navigation SHALL group the sections like T3 Code's settings sidebar: an unlabelled
Preferences group with Notifications and Appearance, Agents with Assistant, Mail with Screener and
Destinations, Connections with Accounts and Agent access, and an unlabelled More group with About,
in that order. On narrow screens the group headings are hidden and the sections scroll in one row.
`#/settings` and unknown sections SHALL show Accounts. Pressing Esc, the close button or the
browser's Back SHALL close the overlay and return to the mail view as it was.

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

#### Scenario: Agent access link
- **WHEN** the client loads with the hash `#/settings/access`
- **THEN** the Settings overlay is open with Agent access selected

#### Scenario: Grouped navigation
- **WHEN** the Settings overlay is open on a wide window
- **THEN** the navigation shows Notifications and Appearance first, then the headings Agents, Mail
  and Connections with their sections, then About

#### Scenario: Appearance link
- **WHEN** the client loads with the hash `#/settings/appearance`
- **THEN** the Settings overlay is open with Appearance selected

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

### Requirement: Appearance section
The Appearance section SHALL offer a mode, System, Light or Dark, and a theme. System SHALL follow
the operating system's light or dark setting and switch when it changes. The themes SHALL be
Kinglet (the default), Ocean, Grove, Ember and Iris, and under "Popular editor themes" GitHub, One,
Dracula, Tokyo Night, Catppuccin, Nord, Gruvbox, Solarized and Rosé Pine. Every theme SHALL have a
light and a dark variant, and each SHALL show a preview of its colors in the current mode. A choice
SHALL apply at once, be stored per device and be applied before the first paint on the next load.

#### Scenario: Defaults
- **WHEN** a browser that never chose an appearance opens Settings > Appearance
- **THEN** System and Kinglet are selected and the colors follow the operating system

#### Scenario: Pick a theme
- **WHEN** the user picks Dark and then Dracula
- **THEN** the whole client switches to Dracula's dark colors without a reload

#### Scenario: Follow the system
- **WHEN** the mode is System with Nord and the operating system switches from light to dark
- **THEN** the client switches from Nord's light to Nord's dark colors

#### Scenario: Next load
- **WHEN** the user chose Light with Gruvbox and reloads the page
- **THEN** the page paints in Gruvbox's light colors from the start

#### Scenario: Readable text
- **WHEN** any theme variant is shown
- **THEN** body text contrasts at least 4.5:1 with the background, the sidebar and a selected row
