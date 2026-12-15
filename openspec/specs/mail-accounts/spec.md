# mail-accounts Specification

## Purpose
Lets the user connect mail accounts from the major providers to Kinglet and manage their credentials
safely.

## Requirements

### Requirement: Provider presets
The system SHALL offer presets that fill in IMAP and SMTP host, port and security for iCloud,
Gmail, Outlook, Yahoo and Fastmail, plus a custom option where the user enters them. Each preset
SHALL tell the user which kind of password the provider requires. The Gmail preset SHALL offer
"Sign in with Google" and the Outlook preset "Sign in with Microsoft" next to the app-password form.

#### Scenario: iCloud preset
- **WHEN** the user picks iCloud and enters `jane@icloud.com`
- **THEN** IMAP is `imap.mail.me.com:993` (TLS), SMTP is `smtp.mail.me.com:587` (STARTTLS), and the
  dialog asks for an app-specific password

#### Scenario: Custom server
- **WHEN** the user picks "Other IMAP"
- **THEN** the dialog asks for IMAP and SMTP host, port, security and username

#### Scenario: Gmail preset
- **WHEN** the user picks Gmail
- **THEN** the dialog shows "Sign in with Google" and still offers the app-password form

### Requirement: Verified add
The system SHALL connect and log in to the IMAP server before saving an account, and SHALL NOT save
the account when that fails. The failure SHALL say whether the server was unreachable or the
credentials were rejected.

#### Scenario: Wrong password
- **WHEN** the user adds an account with a password the server rejects
- **THEN** no account is saved and the dialog shows "The server rejected the username or password"

#### Scenario: Success
- **WHEN** login succeeds
- **THEN** the account appears in the sidebar and its first sync starts

### Requirement: Credential storage
The system SHALL store account passwords and OAuth refresh tokens outside the database in files
readable only by the current user, SHALL never return them over RPC or write them to logs, and SHALL
delete them when the account is removed. OAuth access tokens SHALL only be kept in memory.

#### Scenario: Listing accounts
- **WHEN** a client lists accounts
- **THEN** each entry has id, provider, email, display name, auth method and sync status, and no
  password or token

#### Scenario: OAuth account removed
- **WHEN** the user removes an account added with Google sign-in
- **THEN** its refresh token file is deleted and its access token is dropped from memory

### Requirement: Remove account
The system SHALL remove an account together with its folders, messages, cached bodies and
credentials (the stored password or refresh token and any cached access token). Removing an
account that no longer exists SHALL fail with `notFound`.

#### Scenario: Remove
- **WHEN** the user removes an account
- **THEN** its folders and messages disappear from every connected client

#### Scenario: Password deleted
- **WHEN** the user removes an account added with a password
- **THEN** its password file is deleted from the secret store

### Requirement: Duplicate accounts
The system SHALL refuse to add an account whose email address and IMAP host match an existing
account.

#### Scenario: Same address twice
- **WHEN** the user adds `jane@icloud.com` a second time
- **THEN** the dialog shows that the account already exists

### Requirement: OAuth sign-in
The system SHALL add Gmail and Microsoft (personal, work and school) accounts through the OAuth 2.0
authorization code flow with PKCE (S256), opening the provider's consent page in the user's browser
and receiving the redirect on the Kinglet server at `/oauth/callback`. The system SHALL request
`https://mail.google.com/ openid email` from Google and `offline_access
https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send openid email`
from Microsoft (`common` authority). It SHALL take the address from the ID token, verify IMAP login
with the access token before saving, and refuse duplicates like a password account.

#### Scenario: Sign in with Google
- **WHEN** the user clicks "Sign in with Google" and approves access as `jane@example.com`
- **THEN** the account `jane@example.com` is saved with auth `oauth` / `google`, appears in the
  sidebar and its first sync starts

#### Scenario: Consent denied
- **WHEN** the user cancels on the consent page
- **THEN** no account is saved and the dialog shows that sign-in was cancelled

### Requirement: Sign-in state check
The system SHALL accept a callback only for a pending login whose `state` it issued, at most once,
and within 10 minutes of starting it.

#### Scenario: Unknown state
- **WHEN** `/oauth/callback` is requested with a `state` Kinglet did not issue
- **THEN** the page says the sign-in link is invalid and no token is requested

#### Scenario: Expired state
- **WHEN** the callback arrives more than 10 minutes after the sign-in started
- **THEN** the page says the sign-in expired and no token is requested

### Requirement: OAuth client configuration
The system SHALL use a built-in Microsoft client id overridable with `KINGLET_MICROSOFT_CLIENT_ID`,
and a user-provided Google OAuth client (Desktop app) entered in the add-account dialog or in
Settings, or set with `KINGLET_GOOGLE_CLIENT_ID` and `KINGLET_GOOGLE_CLIENT_SECRET`, environment
values taking precedence. The Google client secret SHALL be stored like a password and never
returned over RPC. The provider status SHALL include the client id in use. A Google client saved in
Kinglet SHALL be clearable. Clearing SHALL be refused while the environment variables define the
client. When a provider has no client id the sign-in button SHALL say what is missing and link to
the README guide.

#### Scenario: No Google client
- **WHEN** the user picks Gmail and no Google client is configured
- **THEN** "Sign in with Google" is unavailable, the dialog explains that a Google OAuth client is
  needed, links to the setup guide and offers fields for the client id and secret

#### Scenario: Google client from the environment
- **WHEN** `KINGLET_GOOGLE_CLIENT_ID` and `KINGLET_GOOGLE_CLIENT_SECRET` are set
- **THEN** "Sign in with Google" is available and the dialog does not offer to edit the client

#### Scenario: Clear the saved Google client
- **WHEN** the user clears a Google client saved in Kinglet
- **THEN** the secret `oauth-google-client` is deleted and Google reports not configured

#### Scenario: Clear refused for environment client
- **WHEN** the Google client comes from environment variables and a client asks to clear it
- **THEN** the request fails with `notConfigured` and the client stays configured

### Requirement: Sign in again
The system SHALL let the user re-run the sign-in for an OAuth account whose sync needs it, keep the
account and its local mail, replace its refresh token, and resume sync. Signing in with a different
address SHALL be refused.

#### Scenario: Re-sign-in
- **WHEN** the user clicks "Sign in again" on `jane@example.com` and approves access
- **THEN** the error clears and sync resumes without re-downloading the mail

#### Scenario: Different address
- **WHEN** the user signs in as `john@example.com` while re-signing-in `jane@example.com`
- **THEN** the tokens are discarded and the dialog says the sign-in was for a different account

### Requirement: Account color
The system SHALL let the user choose one of eight colors for an account in Settings → Accounts, or
leave it on automatic, and SHALL store the choice with the account. An automatic account SHALL get
the color of its position, or the first color no other account uses when that one is taken. The
sidebar SHALL show the color next to the account's address, and message lists that combine accounts
SHALL mark each message with it. With a single account the color SHALL only be shown when the user
chose one. Setting the color of an account that does not exist SHALL fail with `notFound`.

#### Scenario: Choose a color
- **WHEN** the user picks teal for `jane@example.com`
- **THEN** the sidebar shows teal next to `jane@example.com`, its messages in the combined list are
  marked teal, and both still are after a restart

#### Scenario: Automatic color is taken
- **WHEN** the first account is set to sky, the automatic color of the second account
- **THEN** the second account gets another color

#### Scenario: Back to automatic
- **WHEN** the user picks "Auto" for an account
- **THEN** the stored color is removed and the account gets an automatic color again
