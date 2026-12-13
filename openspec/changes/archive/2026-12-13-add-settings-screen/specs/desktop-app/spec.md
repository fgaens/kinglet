## MODIFIED Requirements

### Requirement: Window and menus
The desktop app SHALL provide the standard macOS application, Edit, View, Window and Help menus,
remember the window's size and position between launches, and open links outside the app's own
origin in the default browser. The application menu SHALL contain a "Settings…" item with the
shortcut Cmd+, that shows the window and opens the Settings overlay.

#### Scenario: Copy and paste
- **WHEN** the user presses Cmd+C in a message and Cmd+V in the composer
- **THEN** the text is copied and pasted

#### Scenario: External link
- **WHEN** the user clicks a link to `https://github.com` in a message
- **THEN** it opens in the default browser and the app window stays on Kinglet

#### Scenario: OAuth consent
- **WHEN** the web app navigates to a provider's consent page
- **THEN** the page opens in the default browser and the redirect to
  `http://127.0.0.1:<port>/oauth/callback` reaches the app's server

#### Scenario: Window bounds
- **WHEN** the user resizes the window, quits and reopens the app
- **THEN** the window opens at the same size and position

#### Scenario: Settings from the menu
- **WHEN** the user presses Cmd+, in the desktop app
- **THEN** the window comes to the front with the Settings overlay open
