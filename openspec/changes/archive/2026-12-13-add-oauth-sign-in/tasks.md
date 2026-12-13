## 1. Contracts

- [x] 1.1 `OAuthProvider`, `AccountAuth`, `Account.auth`, `SyncStatus.error.signInRequired`, `oauth` on presets, README guide URL
- [x] 1.2 RPCs `oauth.providers`, `oauth.setGoogleClient`, `oauth.start`, `oauth.finish`, `oauth.cancel`

## 2. Server

- [x] 2.1 PKCE and state helpers, provider definitions, `MICROSOFT_CLIENT_ID` constant and env overrides in `ServerConfig`; tests for challenge and authorize URL
- [x] 2.2 `OAuthClients` (env, stored Google client, built-in Microsoft id) and `OAuthEndpoints`
- [x] 2.3 Token endpoint client (code exchange, refresh, `invalid_grant`) and `OAuthTokens` cache; tests against a fake token server
- [x] 2.4 `OAuthLogins` pending-login store, callback handling (unknown/expired state, provider error, add and re-sign-in); tests
- [x] 2.5 Migration `accounts.auth_json`; `MailStore` reads and writes `auth`
- [x] 2.6 `ConnectTarget` oauth credentials, `MailSync.loadTarget` with refresh and one retry, `signInRequired` sync status; tests
- [x] 2.7 IMAP XOAUTH2 and SMTP OAuth2 options; tests
- [x] 2.8 `GET /oauth/callback` route and RPC handlers

## 3. Web

- [x] 3.1 Sign-in buttons on Gmail and Outlook presets, waiting state, missing-client explanation and Google client fields
- [x] 3.2 "Sign in again" in the sidebar for accounts that need it

## 4. Docs

- [x] 4.1 README "Sign in with Google/Microsoft" with the Google Desktop client steps and the Microsoft registration note

## 5. Verification

- [x] 5.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` pass; demo screenshot of the add-account dialog
