## 1. Contracts

- [x] 1.1 `OAuthProviderStatus.clientId` (nullable string)
- [x] 1.2 RPC `oauth.clearGoogleClient` failing with `AccountError`

## 2. Server

- [x] 2.1 `OAuthClients` returns the client id in `status` and adds `clearGoogleClient` (refused for env clients)
- [x] 2.2 Handler for `oauth.clearGoogleClient`
- [x] 2.3 Tests: client id in the status, clear deletes the secret, clear refused for env clients, removing a password account deletes its password and a second remove fails with `notFound`

## 3. Web

- [x] 3.1 `settingsSections` = `accounts`, `about`; `clearGoogleClientAtom`
- [x] 3.2 `ConfirmDialog` UI component
- [x] 3.3 Export `GoogleClientForm` with an initial client id and a cancel action
- [x] 3.4 `AccountsSection`: account rows (address, provider, auth, sync status, last sync), Sync now, Add account, Remove with confirmation
- [x] 3.5 `selectionAfterRemoval`: reset scope and selected message that belong to the removed account
- [x] 3.6 Sign-in clients: Google (change, clear with confirmation, env read-only) and Microsoft (built-in or env, read-only)
- [x] 3.7 Tests: account labels and sync status, row actions, remove confirmation, selection reset, sign-in client states

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` pass
- [x] 4.2 Run the web build against a temporary `KINGLET_HOME` with fictional accounts and screenshot the Accounts section
