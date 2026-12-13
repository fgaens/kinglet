## Context

`MailAccounts.remove` stops sync, deletes the account row (folders, messages and bodies cascade),
removes the secret stored under the account id (the IMAP password or the OAuth refresh token),
drops cached access tokens, and publishes `AccountsChanged`, `MailboxesChanged` and
`MessagesChanged`. The web client invalidates its queries on those events. `OAuthClients` resolves
the Google client from env vars first, then from the secret `oauth-google-client`. The Microsoft
client comes from `KINGLET_MICROSOFT_CLIENT_ID` or the built-in id.

## Decisions

### Removal reuses the existing RPC

The server already cleans up everything, and existing tests cover the refresh token. A new test
covers the IMAP password. On the client, the mutation passes `accounts`, `mailboxes` and the
aggregate message keys as reactivity keys, so the sidebar updates without waiting for the event
round trip. `selectionAfterRemoval` resets the selected scope when it is a folder of the removed
account and clears the selected message when it belongs to that account. Otherwise the reader would
show "Could not load this message".

### Client id in the provider status

OAuth client ids are public identifiers, sent in every authorize URL. Returning them lets Settings
show which client is used and prefill the edit form. Secrets stay server-side, and the form always
asks for the secret again.

### Clearing the Google client

`oauth.clearGoogleClient` removes `oauth-google-client`. While env vars define the client, the
stored value is ignored anyway, so clearing is refused with `notConfigured` rather than silently
doing nothing. Existing Google accounts keep their refresh tokens but cannot refresh until a client
is configured again. The confirmation says so.

### Presentational components

`AccountsList`, `AccountRow` and `SignInClients` take data and callbacks. The section container
wires atoms to them. Tests render the presentational parts without an RPC runtime.

### Section order

Accounts becomes the first section, so `#/settings`, the gear button and Cmd+, open it. About
moves last, as in T3 Code.
