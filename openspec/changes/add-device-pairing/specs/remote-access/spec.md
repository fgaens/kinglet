## Purpose

Lets a Kinglet host serve its mail to paired devices through one private HTTPS address, on a
listener that is separate from the administrative endpoint and exposes only what devices may use.

## ADDED Requirements

### Requirement: Remote access setting

Remote access SHALL be off and unconfigured by default. Only a local client SHALL be able to
configure, turn on, turn off or remove it. Configuring it SHALL require an external address that
uses `https` and names a host, with an optional port and no path, query or fragment. The server
SHALL refuse to turn remote access on while it listens on a non-loopback address. The remote
listener SHALL use port 4871 on `127.0.0.1` unless the user chooses another port. The server
SHALL NOT move to another port by itself. While remote access is configured, the server SHALL
hold its port, including across restarts. While it is configured but off, the port SHALL answer
every request with 503. If the port is taken when the server starts, remote access SHALL report
that and the host SHALL still serve local clients. Removing the configuration SHALL release the
port. The setting SHALL be stored in the data directory, apart from the server settings, and
SHALL NOT be writable through the server settings. Turning remote access off or removing it SHALL
close every device socket and SHALL keep the paired devices.

#### Scenario: Turn on
- **WHEN** the user turns on remote access with `https://home-mac.tailnet-example.ts.net`
- **THEN** the server listens on `127.0.0.1:4871` for that address and keeps the administrative
  listener unchanged

#### Scenario: Plain HTTP refused
- **WHEN** the user enters `http://home-mac.tailnet-example.ts.net`
- **THEN** the setting is rejected with a message that the address must use HTTPS

#### Scenario: Exposed server
- **WHEN** the server was started with `KINGLET_HOST=0.0.0.0` and the user turns on remote access
- **THEN** it is refused with a message that remote access needs a loopback-only server

#### Scenario: Port taken
- **WHEN** another program listens on port 4871 when the host starts
- **THEN** remote access reports that the port is in use, keeps port 4871 configured and the
  host still serves local clients

#### Scenario: Turned off
- **WHEN** the user turns off remote access while a paired browser is connected
- **THEN** the browser's socket closes, port 4871 answers 503 and the device stays in the Devices
  list

#### Scenario: Not from a device
- **WHEN** a paired device tries to change the remote access setting
- **THEN** the call is refused and the setting does not change

### Requirement: Private route

Kinglet SHALL NOT change network configuration or run network tools to publish the remote
listener. It SHALL show the Tailscale Serve command that forwards the external address, including
its port, to the remote listener. While remote access is off, it SHALL show the command that
removes that forwarding. It SHALL report whether the external address currently reaches this
host's remote listener, without sending any credential. A route that is not reachable SHALL NOT
prevent local use. Any request that Tailscale marks as Funnel traffic from the public internet
SHALL be answered with 403, and remote access SHALL report that Funnel is on.

#### Scenario: Setup instructions
- **WHEN** remote access is on with `https://home-mac.tailnet-example.ts.net:8443` and port 4871
- **THEN** Settings shows the command that forwards HTTPS port 8443 on the host's tailnet name
  to `http://127.0.0.1:4871`

#### Scenario: Route reachable
- **WHEN** the external address forwards to this host's remote listener
- **THEN** remote access reports the route as reachable

#### Scenario: Wrong target
- **WHEN** the external address forwards to the administrative port or to another program
- **THEN** remote access reports that the address does not reach the remote listener

#### Scenario: Funnel
- **WHEN** a request arrives with the `Tailscale-Funnel-Request` header
- **THEN** it is answered with 403 and remote access reports that Funnel is on

### Requirement: Remote surface

The remote listener SHALL have its own routes and SHALL serve only the built web client, the
route probe, the pairing and device-session endpoints, and the RPC socket for paired devices.
Every other path SHALL be answered with 404, including the agent MCP endpoint, the OAuth
callback and the sign-in key check. The listener SHALL NOT accept the sign-in key, in a socket
subprotocol, a header or a cookie. The RPC socket SHALL offer only procedures that a device
permission can allow. Responses SHALL forbid framing, and SHALL allow scripts only from the
remote address and connections only to the remote address.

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

### Requirement: Exact host and origin

Every request to the remote listener SHALL name the configured external host and port in its
`Host` header, or it SHALL be answered with 403. When a request has an `Origin`, the origin SHALL
equal the external address exactly. A socket upgrade and every request that is not `GET` or
`HEAD` SHALL carry that origin, or they SHALL be answered with 403. The checks SHALL run before
any session lookup. `GET` and `HEAD` requests SHALL NOT issue, renew or end a session, and SHALL
NOT change any state.

#### Scenario: Other host name
- **WHEN** a request reaches the remote listener with `Host: 127.0.0.1:4871`
- **THEN** it is answered with 403

#### Scenario: Foreign origin
- **WHEN** a page on `https://evil.example` opens a socket to
  `wss://home-mac.tailnet-example.ts.net/ws` with a valid device cookie
- **THEN** the upgrade is answered with 403

#### Scenario: Another node in the tailnet
- **WHEN** a page on `https://printer.tailnet-example.ts.net` sends a request to collect or renew
  a session with the device cookie
- **THEN** it is answered with 403, even though the browser treats both addresses as the same
  site

#### Scenario: Missing origin on a write
- **WHEN** a program sends a pairing request without an `Origin`
- **THEN** it is answered with 403 and no request is created

### Requirement: Socket bound to one device

The server SHALL decide which device a socket belongs to only when the socket opens, from the
session cookie on the upgrade request. In the same step it SHALL check the session against the
current devices and register the socket for that device. It SHALL NOT take a device identity,
a session or a permission from any message sent on the socket. For every call it SHALL check
that the socket's device still exists and that its permissions allow the call. When the
device's session ends, the server SHALL refuse any further call on its sockets and close them.

#### Scenario: Identity in a message
- **WHEN** a paired device without `assistant` sends a call whose message headers carry another
  device's cookie
- **THEN** the call is checked against the device that opened the socket and is refused

#### Scenario: Revoked while opening
- **WHEN** a device is revoked while one of its sockets is being opened
- **THEN** either the upgrade is refused or the socket opens and is closed by the revocation, and
  no call on it succeeds afterwards

#### Scenario: Session ends on an open socket
- **WHEN** a device's session ends while its socket is open
- **THEN** any further call on that socket is refused and the socket closes
