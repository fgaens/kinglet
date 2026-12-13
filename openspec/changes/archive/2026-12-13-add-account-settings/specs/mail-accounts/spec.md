## MODIFIED Requirements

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
