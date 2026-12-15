## Why

Google sign-in only works after the user creates a Google Cloud project and an OAuth client, which
is too much setup for someone who downloads the Mac app.

## What Changes

- The Mac app can ship with a Google OAuth client, so "Sign in with Google" works without setup.
- The client id and secret are built into the server bundle at build time from
  `KINGLET_BUILTIN_GOOGLE_CLIENT_ID` and `KINGLET_BUILTIN_GOOGLE_CLIENT_SECRET`; the release
  workflow takes them from repository secrets. They are not part of the source, because Google's
  API terms forbid embedding developer credentials in an open source project.
- A Google client saved in Kinglet takes precedence over the built-in one, and environment
  variables over both. Settings offers "Use your own" next to a built-in Google client.

## Non-goals

- Verifying the Google app; the built-in client stays unverified with Google's 100-user limit.
- Building in the Microsoft client id at build time.
- Moving Gmail accounts from one client to the other without signing in again.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-accounts`: a built-in Google client is used when no client is saved or set by environment.
- `settings`: a built-in Google client can be replaced by the user's own.
- `desktop-app`: the build can include a Google client.
