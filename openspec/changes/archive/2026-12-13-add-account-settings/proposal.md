## Why

Accounts can be added from the sidebar but never removed, and the Google OAuth client can only be
entered while adding a Gmail account, with no way to see, change or clear it afterwards. The server
already supports removing accounts (`accounts.remove`), but nothing in the client uses it.

## What Changes

- New Settings section Accounts, shown first:
  - Every account with display name, address, provider, password or OAuth sign-in, sync status and
    last sync time.
  - "Sync now", "Add account" (the existing add-account dialog) and "Remove" behind a
    confirmation. Removing updates the sidebar at once and resets a selection that pointed into the
    removed account.
  - Sign-in clients: whether Google and Microsoft sign-in are configured and where the client
    comes from. A Google client saved in Kinglet can be changed or cleared. Clients set by
    environment variables or built into the app are read-only.
- `oauth.providers` also returns the client id, which is not secret, so the user can tell which
  client is in use. The client secret is still never returned.
- New RPC `oauth.clearGoogleClient` deletes the saved Google client. It is refused while the client
  comes from `KINGLET_GOOGLE_CLIENT_ID`/`KINGLET_GOOGLE_CLIENT_SECRET`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `settings`: Accounts section, now the first section, and its sign-in clients.
- `mail-accounts`: remove from Settings, client id in the provider status, clearing the Google
  client.

## Non-goals

- Editing an account's display name, servers or password.
- Reordering accounts or per-account sync settings.
- Editing the Microsoft client id in the app.

## Impact

- `packages/contracts`: `OAuthProviderStatus.clientId`, RPC `oauth.clearGoogleClient`.
- `apps/server`: `OAuthClients.clearGoogleClient`, client id in the status.
- `apps/web`: `components/settings/AccountsSection.tsx`, `ConfirmDialog`, `GoogleClientForm`
  exported for reuse, `settingsSections` starts with `accounts`.
