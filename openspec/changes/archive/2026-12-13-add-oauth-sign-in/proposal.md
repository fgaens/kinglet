## Why

Gmail and Microsoft accounts only connect with an app password today. Google requires 2-Step
Verification for those, and many Microsoft 365 organizations have turned app passwords off, so for
a large share of users the two most common providers cannot be added at all. Both providers accept
OAuth 2.0 access tokens over IMAP and SMTP (XOAUTH2), which keeps the existing IMAP adapter while
removing the password.

## What Changes

- "Sign in with Google" on the Gmail preset and "Sign in with Microsoft" on the Outlook / Microsoft
  365 preset (personal and work or school accounts). The app-password form stays available on both.
- Authorization code flow with PKCE (S256) and a loopback redirect to the running Kinglet server
  (`/oauth/callback`); `state` is checked against a short-lived pending-login store.
- OAuth client configuration: Microsoft uses a built-in client id (empty until registered) with an
  `KINGLET_MICROSOFT_CLIENT_ID` override; Google is bring-your-own, entered in the add-account
  dialog or set with `KINGLET_GOOGLE_CLIENT_ID` / `KINGLET_GOOGLE_CLIENT_SECRET`. Without a client
  id the sign-in button explains what is missing and links to the README guide.
- Refresh tokens stored in the `SecretStore`; access tokens kept in memory, refreshed before expiry
  and once after an authentication failure.
- A revoked or expired refresh token puts the account in a sync error with a "Sign in again" action
  that re-runs the flow for that account.
- IMAP logs in with XOAUTH2 (`imapflow` `accessToken`), SMTP with nodemailer `OAuth2`.
- README section "Sign in with Google/Microsoft".

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-accounts`: OAuth sign-in for Gmail and Microsoft, client configuration, re-sign-in, refresh
  token storage.
- `mail-sync`: connecting with access tokens, refresh, and the "sign in again" error state.

## Non-goals

- OAuth for iCloud, Yahoo, Fastmail or custom servers (they keep app passwords).
- Gmail API or Microsoft Graph adapters; mail still flows over IMAP and SMTP.
- Signing in from a browser on another machine than the Kinglet server (the redirect is loopback).
- Converting an existing app-password account to OAuth in place (remove and add it again).
- A general settings screen; the Google client is entered where it is needed, in the dialog.

## Impact

- New server module `apps/server/src/oauth` (PKCE, provider definitions, token endpoint client,
  pending logins, token cache) and an HTTP route `GET /oauth/callback`.
- New RPCs `oauth.providers`, `oauth.setGoogleClient`, `oauth.start`, `oauth.finish`,
  `oauth.cancel`.
- `Account` gains `auth` (`password` or `oauth` with provider); new column `accounts.auth_json`.
- `SyncStatus.error` gains an optional `signInRequired` flag.
- New env vars `KINGLET_GOOGLE_CLIENT_ID`, `KINGLET_GOOGLE_CLIENT_SECRET`,
  `KINGLET_MICROSOFT_CLIENT_ID`. No new dependencies.
