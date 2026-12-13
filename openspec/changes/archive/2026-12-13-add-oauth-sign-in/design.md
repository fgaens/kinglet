## Context

Builds on `mail-accounts` and `mail-sync`. Accounts are IMAP/SMTP with a password from the
`SecretStore`; `MailSync.loadTarget` turns an account into a `ConnectTarget` for the adapter. Kinglet
runs as a local server on `127.0.0.1:<port>` that the browser UI talks to, so the server itself can
receive the OAuth redirect.

## Goals / Non-Goals

**Goals:** OAuth accounts behave exactly like password accounts after sign-in (same adapter, sync,
compose); no token ever reaches the database, RPC responses or logs.

**Non-Goals:** provider APIs (Gmail API, Graph), OAuth for other presets, remote browsers.

## Decisions

### Authorization code + PKCE with a loopback redirect

`oauth.start` creates a pending login: random `state` (32 bytes, base64url), PKCE verifier
(32 bytes) and S256 challenge, provider, intent (`add` with display name, or `reauth` with an
account id), redirect URI and an expiry of 10 minutes. It returns the consent URL and a `loginId`.
The web UI opens the URL in a new tab and calls `oauth.finish(loginId)`, which waits until the
callback completes or the login expires; `oauth.cancel(loginId)` abandons it.

`GET /oauth/callback` looks the `state` up, removes it (single use) and rejects unknown or expired
states with an error page. It exchanges the code with the verifier, reads the address from the ID
token, verifies IMAP login with the access token, saves the account (or replaces the tokens of the
account being re-signed-in), and resolves the pending login. The page tells the user to return to
Kinglet.

Redirect URIs per provider:

| Provider | Redirect | Registration |
|---|---|---|
| Google (Desktop app client) | `http://127.0.0.1:<port>/oauth/callback` | none, loopback IPs allowed on any port |
| Microsoft (public client) | `http://localhost:<port>/oauth/callback` | `http://localhost/oauth/callback`; Entra ignores the port for `localhost` only and matches the path |

The ID token is decoded without signature verification: it comes straight from the token endpoint
over TLS in exchange for our code, which OpenID Connect allows. Address claim: `email`, falling back
to `preferred_username` (Microsoft work accounts).

### Provider definitions and client ids

`oauth/providers.ts` holds endpoints, scopes and extra authorize parameters:

| | Google | Microsoft |
|---|---|---|
| Authorize | `accounts.google.com/o/oauth2/v2/auth` | `login.microsoftonline.com/common/oauth2/v2.0/authorize` |
| Token | `oauth2.googleapis.com/token` | `login.microsoftonline.com/common/oauth2/v2.0/token` |
| Scopes | `https://mail.google.com/ openid email` | `offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send openid email` |
| Extra | `access_type=offline`, `prompt=consent` | `prompt=select_account` |
| Secret | required (Desktop clients still send it) | none (public client) |

Client resolution (`OAuthClients`): env var first, then for Google the client stored with
`oauth.setGoogleClient` (JSON in the `SecretStore` under `oauth-google-client`), for Microsoft the
built-in constant `MICROSOFT_CLIENT_ID` (empty for now). `oauth.providers` reports per provider
whether a client is configured and where it comes from, never the secret.

### Tokens

`OAuthTokens` keeps `{ accessToken, expiresAt }` per account in memory. `accessToken(account)`
returns the cached token while it is valid for at least 60 more seconds, otherwise refreshes with the
stored refresh token and stores a rotated refresh token when the provider returns one. Concurrent
callers share one refresh per account. A token endpoint answer `invalid_grant` means the grant is
revoked or expired: it fails with `MailProviderError { reason: "auth", signInRequired: true }`.

`MailSync.loadTarget` builds `credentials: { _tag: "oauth", accessToken }` for OAuth accounts.
Connecting retries once with a forced refresh when the server rejects the access token. The sync
worker stores `signInRequired` in the error status and stops retrying until the user signs in again;
re-sign-in restarts the worker.

### Account auth stored next to the config

`Account.auth` is `{ _tag: "password" }` or `{ _tag: "oauth", provider }`, stored in a new
`accounts.auth_json` column defaulting to password, so existing accounts are unchanged. The token
endpoint URLs are injectable (`OAuthEndpoints`) so tests run against a local fake token server.

### Adapters

`ConnectTarget.credentials` becomes `password | oauth`. IMAP: `auth: { user, accessToken }`, which
imapflow sends as XOAUTH2. SMTP: `auth: { type: "OAuth2", user, accessToken }`.

### Web

The preset step for Gmail and Outlook shows a provider sign-in button above the app-password form.
The tab is opened synchronously on click (`about:blank`, opener cleared) and pointed at the consent
URL once `oauth.start` answers, so popup blockers allow it. While waiting the dialog shows "Finish
signing in in your browser" with Cancel. Without a configured client the button is disabled with a
reason and a link to the README; for Google the dialog also offers fields for the client id and
secret. The sidebar shows "Sign in again" on accounts whose error has `signInRequired`.

## Risks / Trade-offs

- [Google "Testing" publishing status expires refresh tokens after 7 days] → README tells users to
  set it to "In production"; the revocation path covers it anyway.
- [Microsoft built-in client id is empty until registered] → button explains and the env override
  works meanwhile.
- [Long-lived IMAP sessions outlive the access token] → servers keep authenticated sessions; a
  reconnect fetches a fresh token.
- [Browser on another machine cannot reach the loopback redirect] → out of scope; app passwords
  remain.
