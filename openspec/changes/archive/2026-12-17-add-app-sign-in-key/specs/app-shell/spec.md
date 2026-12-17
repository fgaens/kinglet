## MODIFIED Requirements

### Requirement: Connection state
The client SHALL connect to the server's RPC endpoint on load, show whether it is connected,
connecting or disconnected, and reconnect automatically with backoff after a drop. When it has no
sign-in key, or a connection fails and the server rejects its key, it SHALL show a sign-in screen
that says to open the link Kinglet printed when it started.

#### Scenario: Server restart
- **WHEN** the server stops and starts again while the client is open
- **THEN** the indicator shows disconnected, then connected again without a page reload

#### Scenario: Not signed in
- **WHEN** a browser without a sign-in key opens `http://127.0.0.1:4870/`
- **THEN** it shows "Sign in to Kinglet" and says to open the link Kinglet printed when it started
