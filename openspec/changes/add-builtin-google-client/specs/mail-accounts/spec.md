## MODIFIED Requirements

### Requirement: OAuth client configuration
The system SHALL use a built-in Microsoft client id overridable with `KINGLET_MICROSOFT_CLIENT_ID`.
For Google it SHALL use, in this order, the client set with `KINGLET_GOOGLE_CLIENT_ID` and
`KINGLET_GOOGLE_CLIENT_SECRET`, a user-provided Google OAuth client (Desktop app) entered in the
add-account dialog or in Settings, and a Google client built into the app. A built-in Google client
SHALL count only when both its id and its secret are present. The Google client secret SHALL be
stored like a password and never returned over RPC. The provider status SHALL include the client id
in use. A Google client saved in Kinglet SHALL be clearable, after which the built-in client is
used when the build has one. Clearing SHALL be refused while the environment variables define the
client. When a provider has no client id the sign-in button SHALL say what is missing and link to
the README guide.

#### Scenario: No Google client
- **WHEN** the user picks Gmail and no Google client is configured or built in
- **THEN** "Sign in with Google" is unavailable, the dialog explains that a Google OAuth client is
  needed, links to the setup guide and offers fields for the client id and secret

#### Scenario: Built-in Google client
- **WHEN** the build has a Google client and the user picks Gmail without having saved a client
- **THEN** "Sign in with Google" is available, the dialog offers no client fields and the sign-in
  uses the built-in client id and secret

#### Scenario: Saved client over the built-in one
- **WHEN** the build has a Google client and the user saves their own
- **THEN** Google reports source `settings` with the saved client id

#### Scenario: Google client from the environment
- **WHEN** `KINGLET_GOOGLE_CLIENT_ID` and `KINGLET_GOOGLE_CLIENT_SECRET` are set
- **THEN** "Sign in with Google" is available and the dialog does not offer to edit the client

#### Scenario: Clear the saved Google client
- **WHEN** the user clears a Google client saved in Kinglet in a build without a Google client
- **THEN** the secret `oauth-google-client` is deleted and Google reports not configured

#### Scenario: Clear falls back to the built-in client
- **WHEN** the user clears a Google client saved in Kinglet in a build with a Google client
- **THEN** the secret `oauth-google-client` is deleted and Google reports source `builtin`

#### Scenario: Clear refused for environment client
- **WHEN** the Google client comes from environment variables and a client asks to clear it
- **THEN** the request fails with `notConfigured` and the client stays configured
