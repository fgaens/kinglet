## MODIFIED Requirements

### Requirement: Sync status and manual refresh
The system SHALL expose per-account sync status (`idle`, `syncing`, `error` with message and time)
and SHALL let the user trigger a sync. An error that only a new sign-in can fix SHALL be marked as
requiring sign-in.

#### Scenario: Server unreachable
- **WHEN** the IMAP server cannot be reached
- **THEN** the account shows an error with the reason and sync retries with backoff

#### Scenario: Sign-in required
- **WHEN** an OAuth account's refresh token is revoked
- **THEN** the account shows an error with a "Sign in again" action and sync stops retrying until the
  user signs in

## ADDED Requirements

### Requirement: OAuth access tokens
The system SHALL connect OAuth accounts with an access token over IMAP (XOAUTH2) and SMTP (OAuth2),
refresh the token with the stored refresh token before it expires, store a rotated refresh token,
and refresh once more and retry when the server rejects an access token.

#### Scenario: Token about to expire
- **WHEN** the cached access token expires in less than a minute
- **THEN** the next connection uses a freshly refreshed token

#### Scenario: Token rejected
- **WHEN** the IMAP server rejects a cached access token
- **THEN** the system refreshes it once and reconnects without surfacing an error
