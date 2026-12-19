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
expired. It SHALL NOT mention or accept a sign-in link. In the compact layout, the client SHALL
show "Reconnecting…" when it has been disconnected for 2 seconds, and "Can't reach <host name>"
with the time of the last successful contact and Retry when it has been disconnected for 10
seconds or the device reports no network. While either message shows it SHALL keep showing what
it loaded and SHALL disable every action that changes mail or sends, and it SHALL NOT queue
changes other than draft saves, which it SHALL keep on the device until the host acknowledges
them and save when the connection returns. After
more than 30 seconds in the background, it SHALL reload the lists, counts and host health when it
returns to the front. On a remote address it SHALL keep the host's name and the time of the last
contact on the device, without any mail other than unconfirmed drafts, and remove them when the
session ends.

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

#### Scenario: Short drop on a phone
- **WHEN** the socket closes and reconnects within 1 second on an iPhone
- **THEN** no connection message is shown

#### Scenario: Lost network on a phone
- **WHEN** an iPhone loses its network for 15 seconds while showing the Inbox
- **THEN** the Inbox stays visible with "Can't reach Home Mac · Last contact 14:32 · Retry" and
  Archive is disabled

#### Scenario: Writing while offline
- **WHEN** an iPhone loses its network while the user writes a reply and the network returns
- **THEN** Send is disabled with "Offline" meanwhile, and the reply is saved on the host after
  the connection returns

#### Scenario: Back to the app
- **WHEN** the user returns to Kinglet on an iPhone after 10 minutes in the background, during
  which two messages were released
- **THEN** the lists reload and show the two messages

#### Scenario: Revoked while offline
- **WHEN** the iPhone is revoked on the host while it has no network, and the network returns
- **THEN** it shows "Link this device", no longer shows mail and has forgotten the host's name,
  and a draft it could not save while offline is lost
