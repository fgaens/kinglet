## ADDED Requirements

### Requirement: Built-in Google client
The build SHALL include a Google OAuth client in the bundled server when
`KINGLET_BUILTIN_GOOGLE_CLIENT_ID` and `KINGLET_BUILTIN_GOOGLE_CLIENT_SECRET` are both set, build
without one when neither is set, and fail when only one is set. The values SHALL NOT be stored in
the repository. The release workflow SHALL take them from the `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` repository secrets.

#### Scenario: Build with a Google client
- **WHEN** the build runs with both variables set
- **THEN** the bundled server reports Google sign-in as configured with source `builtin`

#### Scenario: Build without a Google client
- **WHEN** a developer runs `pnpm desktop:dist` without the variables
- **THEN** the app is built and Google sign-in asks for the user's own client

#### Scenario: Only the client id
- **WHEN** the build runs with `KINGLET_BUILTIN_GOOGLE_CLIENT_ID` set and no secret
- **THEN** the build fails and names both variables
