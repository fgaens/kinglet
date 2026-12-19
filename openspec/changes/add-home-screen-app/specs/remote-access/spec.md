## MODIFIED Requirements

### Requirement: Remote surface

The remote listener SHALL have its own routes and SHALL serve only the built web client, the
route probe, the pairing and device-session endpoints, and the RPC socket for paired devices.
Every other path SHALL be answered with 404, including the agent MCP endpoint, the OAuth
callback and the sign-in key check. The listener SHALL NOT accept the sign-in key, in a socket
subprotocol, a header or a cookie. The RPC socket SHALL offer only procedures that a device
permission can allow. Responses SHALL forbid framing, and SHALL allow scripts, service workers
and the web app manifest only from the remote address and connections only to the remote
address.

#### Scenario: Administrative paths absent
- **WHEN** a paired browser requests any path that the administrative listener serves and the
  remote listener does not
- **THEN** it is answered with 404

#### Scenario: MCP stays local
- **WHEN** a request reaches the remote listener at the MCP path with a valid agent access token
- **THEN** it is answered with 404

#### Scenario: Sign-in key refused
- **WHEN** a socket upgrade on the remote listener offers the host's sign-in key and no device
  session
- **THEN** it is answered with 401

#### Scenario: OAuth callback stays local
- **WHEN** a request reaches the remote listener at the OAuth callback path
- **THEN** it is answered with 404 and no sign-in completes

#### Scenario: No data directory
- **WHEN** a paired device asks for the server info
- **THEN** the call is refused, and the device reads the environment description instead

#### Scenario: Worker and manifest policy
- **WHEN** the remote listener serves the web client's page
- **THEN** its content security policy contains `worker-src 'self'` and `manifest-src 'self'`
