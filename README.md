<img src="assets/icon.svg" width="64" height="64" alt="">

# Kinglet

An AI-native mail client. Bring your own agent subscription (Claude Code, Codex) and your own mail
accounts (Gmail, Outlook, iCloud, any IMAP server).

## Develop

```sh
pnpm install
pnpm dev          # server on :4870 + web on :5173 (data in ./.kinglet-dev)
pnpm test
pnpm typecheck
pnpm lint
pnpm test:it      # integration tests against GreenMail (needs Docker)
```

`pnpm build && pnpm start` serves the built web app from the server at http://127.0.0.1:4870.

| Path                 | What                                                            |
| -------------------- | --------------------------------------------------------------- |
| `apps/server`        | Effect 4 server: SQLite, WebSocket RPC, mail and agent adapters |
| `apps/web`           | React 19 + Vite + Tailwind 4 client                             |
| `packages/contracts` | Schema + RPC contracts shared by server and clients             |
| `packages/markdown`  | Markdown to mail-safe HTML, shared by server and web            |
| `openspec/`          | Specs and change proposals                                      |

## Sign in with Google/Microsoft

Gmail and Outlook / Microsoft 365 accounts can be added with "Sign in with Google" or "Sign in with
Microsoft" instead of an app password. Kinglet opens the provider's consent page in your browser and
receives the answer on the running server (`http://127.0.0.1:<port>/oauth/callback` for Google,
`http://localhost:<port>/oauth/callback` for Microsoft), so sign in from the machine that runs
Kinglet. Refresh tokens are stored next to the account passwords in `~/.kinglet/secrets`. App
passwords keep working for both providers.

| Variable                       | Use                                                   |
| ------------------------------ | ----------------------------------------------------- |
| `KINGLET_GOOGLE_CLIENT_ID`     | Google OAuth client id (overrides the one in the app) |
| `KINGLET_GOOGLE_CLIENT_SECRET` | Google OAuth client secret                            |
| `KINGLET_MICROSOFT_CLIENT_ID`  | Microsoft application id (overrides the built-in one) |

### Google: create your own OAuth client

Google sign-in uses your own Google Cloud OAuth client of type Desktop app.

1. Open [console.cloud.google.com](https://console.cloud.google.com/) and create a project, for
   example `kinglet-mail`.
2. Go to **APIs & Services → Library** and enable the **Gmail API**.
3. Go to **Google Auth Platform → Branding**, click **Get started** and fill in an app name
   (`Kinglet`) and your support and contact email. Choose **External** as audience.
4. Under **Data access → Add or remove scopes**, add `https://mail.google.com/` manually and save.
5. Under **Clients → Create client**, pick application type **Desktop app**, name it `Kinglet` and
   create it. Copy the client id (`1234567890-abc.apps.googleusercontent.com`) and the client
   secret.
6. Under **Audience**, click **Publish app** so the publishing status is **In production**. In
   "Testing" Google expires refresh tokens after 7 days and you would have to sign in again weekly.
7. In Kinglet, open **Add account → Gmail**, enter the client id and secret and click
   **Save client**, then **Sign in with Google**. Or set the two environment variables above.

The app stays unverified: Google shows "Google hasn't verified this app" (continue with
**Advanced → Go to Kinglet**) and allows at most 100 users, which is fine for personal use.

### Microsoft: register the application

Kinglet has a built-in Microsoft client id (`MICROSOFT_CLIENT_ID` in
`apps/server/src/oauth/providers.ts`); this build ships it empty, so set
`KINGLET_MICROSOFT_CLIENT_ID` to your own registration until it is filled in.

1. In [entra.microsoft.com](https://entra.microsoft.com/) go to **App registrations → New
   registration**. Supported account types: **Accounts in any organizational directory and
   personal Microsoft accounts**.
2. Add the platform **Mobile and desktop applications** with redirect URI
   `http://localhost/oauth/callback` (a public client, no secret; Entra ignores the port for
   `localhost`).
3. Under **API permissions** add the delegated permissions `offline_access`, `openid`, `email` and,
   from **APIs my organization uses → Office 365 Exchange Online**, `IMAP.AccessAsUser.All` and
   `SMTP.Send`.
4. Use the **Application (client) id** as `KINGLET_MICROSOFT_CLIENT_ID`, for example
   `00000000-0000-0000-0000-000000000000`.

Work or school accounts may need an administrator to consent to these permissions and to allow IMAP
and SMTP AUTH for the mailbox.

## License

[MIT](LICENSE)
