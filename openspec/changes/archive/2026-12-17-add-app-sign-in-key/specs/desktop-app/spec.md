## MODIFIED Requirements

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
