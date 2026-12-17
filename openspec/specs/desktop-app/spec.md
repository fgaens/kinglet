# desktop-app Specification

## Purpose
Defines the packaged macOS app: how it runs the bundled server, its window and menus, and how it
is built, signed and updated.

## Requirements

### Requirement: Bundled server lifecycle
The desktop app SHALL start the bundled Kinglet server on `127.0.0.1` with a free port when it
launches, open its window once the server answers, and stop the server when it quits. It SHALL use
`$KINGLET_HOME` when set and the server's default `~/.kinglet` otherwise. It SHALL open the window
with the sign-in link the server prints, and SHALL leave that link out of the server output it
shows or writes.

#### Scenario: Launch
- **WHEN** the user opens Kinglet.app
- **THEN** a server process listens on a free `127.0.0.1` port and the window shows the mail UI
  without asking the user to sign in

#### Scenario: Quit
- **WHEN** the user quits the app
- **THEN** the server process exits and no Kinglet server process remains

#### Scenario: Port in use
- **WHEN** another Kinglet server already listens on the port the app used last time
- **THEN** the app starts its own server on a different free port

#### Scenario: Server error
- **WHEN** the server stops unexpectedly and the app shows its recent output
- **THEN** the output does not contain the sign-in key

### Requirement: Single instance
The desktop app SHALL run at most one instance; a second launch SHALL focus the existing window.

#### Scenario: Second launch
- **WHEN** the app is running and the user opens it again
- **THEN** no second server starts and the existing window comes to the front

### Requirement: Agent CLIs on PATH
The desktop app SHALL give the server the user's login-shell `PATH` so installed agent CLIs are
found.

#### Scenario: Homebrew CLI
- **WHEN** `claude` is installed in `/opt/homebrew/bin` and the app is opened from Finder
- **THEN** the server finds the `claude` CLI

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

### Requirement: Packaging and signing
The build SHALL produce a universal `.dmg` and `.zip` with app id `app.kinglet.desktop` and product
name "Kinglet". It SHALL sign with the hardened runtime and notarize only when signing and
notarization secrets are provided, and build unsigned otherwise.

#### Scenario: Local build without secrets
- **WHEN** a developer runs `pnpm desktop:dist` without `CSC_LINK`
- **THEN** an unsigned `.dmg` and `.zip` are produced

#### Scenario: Release build
- **WHEN** a `v*` tag is pushed and the signing and notarization secrets are configured
- **THEN** the workflow uploads a signed, notarized build to a draft GitHub Release

### Requirement: Auto-update
A packaged, signed app SHALL check GitHub Releases for a newer version on launch and periodically,
download it in the background and install it on quit.

#### Scenario: New release
- **WHEN** a newer published release exists
- **THEN** the update downloads and applies the next time the app quits
