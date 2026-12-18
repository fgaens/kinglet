## MODIFIED Requirements

### Requirement: Connection state
The client SHALL connect to the server's RPC endpoint on load, show whether it is connected,
connecting or disconnected, and reconnect automatically with backoff after a drop. On the
administrative address, when it has no sign-in key, or a connection fails and the server rejects
its key, it SHALL show a sign-in screen that says to open the link Kinglet printed when it
started. On a remote address, when it has no device session or the session has ended, it SHALL
show a **Link this device** screen instead. That screen SHALL ask for a device name, defaulting
to the browser and operating system, show the code to type on the host while the request waits,
and say when pairing is not open on the host, when the request is denied and when it has
expired. It SHALL NOT mention or accept a sign-in link.

#### Scenario: Server restart
- **WHEN** the server stops and starts again while the client is open
- **THEN** the indicator shows disconnected, then connected again without a page reload

#### Scenario: Not signed in
- **WHEN** a browser without a sign-in key opens `http://127.0.0.1:4870/`
- **THEN** it shows "Sign in to Kinglet" and says to open the link Kinglet printed when it started

#### Scenario: Not linked
- **WHEN** a browser without a device session opens `https://home-mac.tailnet-example.ts.net`
- **THEN** it shows "Link this device" with a name field and no mention of a sign-in link

#### Scenario: Waiting for approval
- **WHEN** the user requests access on that screen
- **THEN** it shows the 6-digit code and says to type it in Kinglet on the host

#### Scenario: Pairing not open
- **WHEN** the user requests access while nobody has Link a device open on the host
- **THEN** the screen says to choose Link a device on the host first and keeps the name

#### Scenario: Approved
- **WHEN** the host approves the request
- **THEN** the client connects and shows the Inbox without a reload by the user

#### Scenario: Session revoked
- **WHEN** the device is revoked while the client is open
- **THEN** the client shows "Link this device" and no longer shows mail
