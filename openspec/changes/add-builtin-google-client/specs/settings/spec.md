## MODIFIED Requirements

### Requirement: Sign-in clients
The Accounts section SHALL show for Google and Microsoft whether sign-in is configured, the client
id in use and where it comes from: saved in Kinglet, an environment variable, or built in. A Google
client saved in Kinglet SHALL be changeable and clearable, with confirmation before clearing. A
client from environment variables SHALL be read-only, with a note naming the variables. A built-in
Microsoft client SHALL be read-only. A built-in Google client SHALL be replaceable by the user's
own client.

#### Scenario: Google not configured
- **WHEN** no Google client is configured
- **THEN** Google shows "Not configured", a link to the setup guide and a way to enter a client id
  and secret

#### Scenario: Change the Google client
- **WHEN** a Google client is saved in Kinglet and the user chooses Change
- **THEN** a form opens with the client id filled in and an empty secret field

#### Scenario: Google client from the environment
- **WHEN** `KINGLET_GOOGLE_CLIENT_ID` and `KINGLET_GOOGLE_CLIENT_SECRET` are set
- **THEN** Google shows the client id, a note that it is set by those variables, and no Change or
  Clear

#### Scenario: Built-in Google client
- **WHEN** the build has a Google client and none is saved in Kinglet
- **THEN** Google shows "Built into Kinglet", no Change or Clear, and "Use your own", which opens a
  form with empty client id and secret fields

#### Scenario: Built-in Microsoft client
- **WHEN** the build has a Microsoft client id and `KINGLET_MICROSOFT_CLIENT_ID` is not set
- **THEN** Microsoft shows "Built into Kinglet" and cannot be edited
