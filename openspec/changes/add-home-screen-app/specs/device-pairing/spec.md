## MODIFIED Requirements

### Requirement: Device session

The server SHALL keep a device session in a cookie that is `Secure`, `HttpOnly`,
`SameSite=Strict`, scoped to the whole remote address, not shared with any other domain and
long-lived. It SHALL set or renew that cookie only in response to a `POST` with the exact remote
origin. It SHALL store only a digest of the session secret. The session SHALL end when the
device is revoked, when the device signs out, or when the device has not been used for 90 days.
The server SHALL enforce that idle limit itself, whatever the cookie's lifetime. When a device
was paired with a tailnet login, every later request from that device SHALL carry the same
login, or it SHALL be refused. The administrative listener SHALL NOT accept a device session. A
device session SHALL NOT be usable as an agent access token or as the sign-in key. When a session
is renewed, the server SHALL keep the digest of the previous secret. For 60 seconds after the
renewal it SHALL accept the previous secret without renewing again. After that it SHALL refuse the
previous secret with the reason that another app renewed the link, and the client SHALL say so
and ask to link this app on its own.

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

#### Scenario: Request during renewal
- **WHEN** one tab renews the session while another tab of the same browser sends a request with
  the previous cookie
- **THEN** both requests succeed

#### Scenario: Two apps share a secret
- **WHEN** a Mac web app made with Add to Dock copied Safari's cookie, Safari renewed the session
  31 days later, and the web app opens a day after that
- **THEN** the web app shows "Another Kinglet app on this device renewed this link. Link this app
  on its own." and Safari stays linked
