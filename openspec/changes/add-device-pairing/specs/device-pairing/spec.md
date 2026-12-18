## Purpose

Lets the user link a browser or a second Mac to a Kinglet host with its own revocable access,
approved on the host, and keeps that access from working on a copy of the profile.

## ADDED Requirements

### Requirement: Pairing window

The server SHALL accept pairing requests only while a local client has **Link a device** open.
The window SHALL close when that client closes it, when the client disconnects, after 5 minutes
or after 5 wrong codes. Closing the window SHALL deny every request that has not been approved.
Outside the window, a pairing request SHALL be refused with a message to choose **Link a device**
on the host first.

#### Scenario: Window closed
- **WHEN** a browser requests access while nobody has Link a device open on the host
- **THEN** the request is refused and the browser says to choose Link a device on the host first

#### Scenario: Window times out
- **WHEN** Link a device has been open for 5 minutes
- **THEN** it closes and pending requests are denied

### Requirement: Pairing request

A browser on the remote address without a device session SHALL be able to request access with a
device name of 1 to 64 characters without control or format characters. The server SHALL
answer with a 6-digit code for the requester to show, and with the number of seconds until the
request expires. It SHALL bind the request to the requesting browser with a short-lived secret
that only that browser holds. It SHALL record the browser and operating system that the request
reports, and the tailnet login and the source address that the route forwards, when present. A
request SHALL expire when the pairing window closes. It SHALL be usable once: after collection,
denial or expiry it SHALL NOT issue a session again. At most 3 requests SHALL be pending at a
time and at most 10 SHALL be created in 10 minutes. Requests beyond either limit SHALL be refused
with a message to try again later. Pending requests SHALL NOT survive a restart. Neither the code
nor the request SHALL include or reveal the sign-in key.

#### Scenario: Request access
- **WHEN** a browser opens `https://home-mac.tailnet-example.ts.net` during the pairing window
  and requests access as `Jane's MacBook Air`
- **THEN** it shows a 6-digit code and waits for approval on the host

#### Scenario: Invisible characters
- **WHEN** a request names the device `Jane's MacBook Air` followed by a right-to-left override
- **THEN** the request is refused because the name contains a format character

#### Scenario: Too many requests
- **WHEN** three requests are pending and another browser requests access
- **THEN** that request is refused with a message to try again later

#### Scenario: Another browser collects
- **WHEN** a different browser tries to collect an approved request without its secret
- **THEN** it receives no session

### Requirement: Approval on the host

Only a local client SHALL approve or deny requests. A device SHALL NOT approve, deny or list
requests. The user SHALL approve by typing the code that the requesting device shows. The
server SHALL find the pending request with that code. Before approving, the host SHALL show that
request's device name, its reported browser and operating system, and its tailnet login and
source address when known. Approval SHALL grant `mail` and SHALL let the user also grant
`assistant`, which is off by default. A code that matches no pending request SHALL count as a
wrong code. Approval SHALL check the device limit and create the device in one step, and SHALL
move the request from pending to approved in one state change.

#### Scenario: Approve
- **WHEN** the user types `482913`, which `Jane's MacBook Air` shows, and confirms the request it
  matches
- **THEN** the MacBook can collect a session with mail access

#### Scenario: Confirmation details
- **WHEN** the typed code matches a request that the route marked with the login
  `jane@example.com` and the source address `100.64.0.7`
- **THEN** the host shows the device name, browser, `jane@example.com` and `100.64.0.7` before the
  user confirms

#### Scenario: Wrong code
- **WHEN** the user types a code that matches no pending request
- **THEN** nothing is approved and the host says the code does not match

#### Scenario: Unexpected request
- **WHEN** a request arrives that the user did not start, and the user closes Link a device
- **THEN** the requesting browser receives no session and is told the request was denied

#### Scenario: Limit
- **WHEN** 20 devices exist and the user approves another request
- **THEN** the approval fails, says to revoke a device first and creates no device

#### Scenario: Device cannot approve
- **WHEN** a paired device calls the approval procedure
- **THEN** the call is refused

### Requirement: Collecting a session

The approved browser SHALL collect its session with a `POST` that carries the request's secret
and the exact remote origin. Collection SHALL be one state change from approved to collected. If
the approved request is not collected within 60 seconds, the server SHALL remove the device that
the approval created. When the request carried a tailnet login, collection SHALL carry the same
login.

#### Scenario: Collect
- **WHEN** the approved browser collects within 60 seconds
- **THEN** it receives a device session and shows the Inbox

#### Scenario: Collected twice
- **WHEN** the same secret is presented again after a successful collection
- **THEN** no second session is issued

#### Scenario: Not collected
- **WHEN** the approved browser was closed and nothing collects within 60 seconds
- **THEN** the device disappears from the host's list

### Requirement: Device session

The server SHALL keep a device session in a cookie that is `Secure`, `HttpOnly`,
`SameSite=Strict`, scoped to the whole remote address, not shared with any other domain and
long-lived. It SHALL set or renew that cookie only in response to a `POST` with the exact remote
origin. It SHALL store only a digest of the session secret. The session SHALL end when the
device is revoked, when the device signs out, or when the device has not been used for 90 days.
The server SHALL enforce that idle limit itself, whatever the cookie's lifetime. When a device
was paired with a tailnet login, every later request from that device SHALL carry the same
login, or it SHALL be refused. The administrative listener SHALL NOT accept a device session. A
device session SHALL NOT be usable as an agent access token or as the sign-in key.

#### Scenario: Reopen later
- **WHEN** the paired browser is closed and reopened a week later
- **THEN** it connects without pairing again

#### Scenario: Not readable by the page
- **WHEN** a script in the web client reads `document.cookie`
- **THEN** the device session is not in it

#### Scenario: Unused for 90 days
- **WHEN** a device has not connected for 90 days
- **THEN** its session no longer works, even though the browser still holds the cookie, and the
  device must pair again

#### Scenario: Other tailnet login
- **WHEN** a device paired by `jane@example.com` sends its cookie from a node signed in as
  `john@example.com`
- **THEN** the request is refused

#### Scenario: Administrative port
- **WHEN** a request to the administrative listener carries a valid device cookie and no sign-in
  key
- **THEN** it is refused as signed out

#### Scenario: Value is not kept
- **WHEN** a device has been paired
- **THEN** neither the database nor any RPC holds its session secret

### Requirement: Device permissions

Approval SHALL grant the `mail` permission, and a local client MAY also grant `assistant`. Only
a local client SHALL change permissions.

| Permission | Allows |
|---|---|
| `mail` | reading the environment, health and host settings; listing accounts and syncing them; reading, searching, flagging, moving, snoozing, deleting and unsubscribing from mail; composing and sending; Reply Later without drafting; Screener decisions; senders and their destinations and notifications; mail and notification events |
| `assistant` | agent conversations in either mode and their events, triage runs, rule runs, reply drafts, Screener and sender suggestions, and refreshing usage |

These SHALL stay local-only for every device: renaming the environment, changing server
settings or rules, learning the writing style, adding, removing or configuring accounts, OAuth
sign-in and client settings, agent access tokens, remote access, devices and pairing approval,
and the server info. A refused call SHALL return a permission error and change nothing. A
device SHALL be able to read its own name and permissions.

#### Scenario: Mail only
- **WHEN** a device without `assistant` starts an agent conversation
- **THEN** the call is refused with a permission error and no agent runs

#### Scenario: Send from a second Mac
- **WHEN** a paired Mac sends a reply to `john@example.com`
- **THEN** the host sends it from the account the user chose

#### Scenario: Settings stay on the host
- **WHEN** a paired device tries to change a rule
- **THEN** the call is refused and the rule does not change

#### Scenario: Own permissions
- **WHEN** the web client on a device asks for its session
- **THEN** it receives the device's name and permissions and no secret

### Requirement: Devices and revocation

A local client SHALL list the devices with their name, permissions, pairing time and last use.
The server SHALL record last use at most once a minute per device. At most 20 devices SHALL
exist. Revoking a device SHALL end its session from the next request on and close its sockets
within one second. Changing a device's permissions SHALL close its sockets so that it reconnects
with the new permissions. A device SHALL be able to sign itself out with a `POST` that carries
the exact remote origin, which revokes its own session. Revocation SHALL NOT claim to remove data
that the device already received.

#### Scenario: Revoke
- **WHEN** the user revokes `Jane's MacBook Air` while it shows the Inbox
- **THEN** its socket closes within one second, it shows the link screen and it can no longer
  read mail

#### Scenario: Others keep working
- **WHEN** one of two paired devices is revoked
- **THEN** the other stays connected

#### Scenario: Grant the assistant
- **WHEN** the user grants `assistant` to a connected device
- **THEN** the device reconnects and can start an agent conversation

#### Scenario: Sign out
- **WHEN** the user chooses Sign out on a paired browser
- **THEN** that device disappears from the host's list and the browser shows the link screen

### Requirement: Copied profiles

The host SHALL keep a per-machine instance next to the profile identity, together with a
digest of the machine's hardware identifier. It SHALL NOT store the identifier itself. When the
profile starts on a machine whose identifier does not match, the host SHALL create a new
instance before it serves requests. Each device, the remote access setting and the sign-in key
SHALL record the instance they were created under. An item from another instance SHALL be
invalid: such a device SHALL NOT authenticate, such a remote access setting SHALL count as
unconfigured, and such a sign-in key SHALL be replaced before the server serves requests. The
server SHALL remove invalid items when it can, and a failed removal SHALL NOT make them valid.
The environment identifier and name SHALL stay the same. The Environments section SHALL say once
that remote access was reset because the profile moved. If the machine identifier cannot be
read, remote access SHALL stay unavailable.

#### Scenario: Copied to a Mac mini
- **WHEN** the data directory is copied to a Mac mini with two paired devices and started there
- **THEN** neither device can connect to the copy, remote access is off, the copy prints a new
  sign-in link and the environment identifier is unchanged

#### Scenario: Interrupted cleanup
- **WHEN** the copy stops after it created its new instance and before it removed the old devices
- **THEN** on the next start those devices still cannot authenticate

#### Scenario: Original keeps working
- **WHEN** the original Mac starts again after the copy was made
- **THEN** its devices still connect and its sign-in key is unchanged

#### Scenario: Restart on the same Mac
- **WHEN** the host restarts on the same Mac, in any run mode
- **THEN** the instance, the devices and the sign-in key stay the same

#### Scenario: First start after upgrade
- **WHEN** a profile from before this change starts
- **THEN** the current machine becomes the baseline, the existing sign-in key is kept and no
  warning is shown
