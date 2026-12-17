## MODIFIED Requirements

### Requirement: Connection state
The client SHALL connect to the server's RPC endpoint on load, show whether it is connected,
connecting or disconnected, and reconnect automatically with backoff after a drop. When a
connection fails and the server reports that the browser is not signed in, the client SHALL open
the server's sign-in page.

#### Scenario: Server restart
- **WHEN** the server stops and starts again while the client is open
- **THEN** the indicator shows disconnected, then connected again without a page reload

#### Scenario: Not signed in
- **WHEN** a browser without the sign-in cookie opens `http://127.0.0.1:4870/`
- **THEN** it is sent to `/sign-in`, which says to open the link Kinglet printed when it started
