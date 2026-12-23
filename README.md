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

The server prints a sign-in link when it starts (`pnpm dev` points it at the web dev server). Open
it once in each browser; without it the app's socket refuses the browser. To sign every browser
out, delete `~/.kinglet/secrets/app-key` (or the one under `$KINGLET_HOME`) and restart.

| Path                 | What                                                            |
| -------------------- | --------------------------------------------------------------- |
| `apps/server`        | Effect 4 server: SQLite, WebSocket RPC, mail and agent adapters |
| `apps/web`           | React 19 + Vite + Tailwind 4 client                             |
| `apps/desktop`       | Electron macOS app that bundles the server and web client       |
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

### Google: the built-in client or your own

The Mac app from GitHub Releases has a Google OAuth client built in, so "Sign in with Google" works
without setup. That client is unverified: Google shows "Google hasn't verified this app" and allows
at most 100 Google accounts across all Kinglet users. A build from source has no Google client.

To use your own Google Cloud OAuth client of type Desktop app, in a build from source or instead of
the built-in one:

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
   **Save client**, then **Sign in with Google**. With a built-in client, open **Settings →
   Accounts → Sign-in clients → Use your own** instead. Or set the two environment variables above.

Your own app stays unverified too: Google shows "Google hasn't verified this app" (continue with
**Advanced → Go to Kinglet**) and allows at most 100 users, which is fine for personal use.

A saved client takes precedence over the built-in one. Gmail accounts keep the client they signed
in with, so after switching clients they ask you to sign in again.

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

## Search

Press `/` or click **Search mail** in the sidebar, and type. Kinglet lists the mail it has stored
whose subject, sender, recipients or text contain every word, newest first. Choose where to search
(**All mail**, an account, or the folder you came from) and narrow it with **Unread** and
**Attachments**. All mail and an account leave out Trash and Junk.

Press Enter, or **Search the mail server**, to also search older mail on the server; **Find more**
fetches the next 100 matches per folder. Press the down arrow to open the first result, and Escape
to return to where you were.

## Organize mail

Use **Sender options** beside From or press `d` to choose Inbox, The Feed or Paper Trail for
past and future mail across all accounts. These views leave server folders unchanged.
**Settings → Senders** also lets you screen first-time senders and optionally move screened-out
mail on the server. **Settings → Notifications** lists sender exceptions and watched conversations.

Use **Reply later** for replies you owe, **Snoozed** for messages that should return at a specific
time and **Waiting for reply** for messages you sent with a reminder. **More message actions**
contains additional commands and their shortcuts.

## Mail for your own agents

Claude Code and Codex on the same computer can use your mail through Kinglet's MCP endpoint.

1. Open **Settings → External agents**, name a token and pick a level.
2. Copy the token and the command Kinglet shows; the token is shown once.

| Level     | Allows                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| Read only | Search and read mail, list folders, senders, Reply later and Waiting                                              |
| Triage    | Also mark, flag, archive and move mail except to Trash, screen senders, set destinations, Reply later and Waiting |
| Clean up  | Also move mail to Trash and unsubscribe with a one-click request                                                  |

No token can send mail or delete mail that is already in Trash, so a Clean up token cannot
unsubscribe where the sender asks for an email. Mail in Trash can be restored until the provider
empties it; Gmail does so after 30 days. Start with Read only.

```sh
claude mcp add --transport http kinglet http://127.0.0.1:4870/mcp \
  --header "Authorization: Bearer kinglet_<token>"

export KINGLET_TOKEN=kinglet_<token>
codex mcp add kinglet --url http://127.0.0.1:4870/mcp --bearer-token-env-var KINGLET_TOKEN
```

The endpoint only answers on `127.0.0.1` and while Kinglet is running. The Mac app keeps its port
between launches; if another program took it, Settings → External agents shows the new URL. Revoke a
token there to cut an agent off.

A token's level limits what an agent can do through Kinglet. An agent that runs commands as you
without a sandbox can read `~/.kinglet` itself, mail passwords included; keep such agents
sandboxed and out of that folder.

## Rules

A rule is a prompt in your own words that the signed-in agent (Claude or Codex) carries out on the
folders you choose. Add one under **Settings → Automation → Rules**.

| Field    | Example                                                                                     |
| -------- | ------------------------------------------------------------------------------------------- |
| Name     | Newsletters                                                                                 |
| Prompt   | Move newsletters I have not opened to Trash. Keep receipts and mail from people I wrote to. |
| Accounts | All accounts                                                                                |
| Level    | Clean up                                                                                    |

Press **Run…**, choose folders and a start date (30 days ago by default). Kinglet loads the folders
back to that date and opens the rule's conversation, where the agent reports what it did. Each rule
keeps one conversation; a run that starts while another is busy waits in its queue.

Rules use the same Read only, Triage and Clean up levels as external agents. A run only changes mail in
the folders and dates it was started on. It never sends mail and never asks you anything: it skips
what is unclear and leaves mail to answer in Reply later or Waiting.

Switch on **Run on new mail** to let a rule work on new Inbox mail as well. This needs **Triage new
mail automatically**: the triage turn that labels new mail also picks the rule that applies to each
message, at most one per message. Kinglet then starts one run per rule on just those messages, and
no automatic draft is made for them. Runs on new mail do not notify you when they finish, only when
they fail.

| New mail                                  | Triage picks | What happens                           |
| ----------------------------------------- | ------------ | -------------------------------------- |
| "This week in news" from news@example.org | Newsletters  | Run on new mail "This week in news"    |
| "Lunch on Friday?" from jane@example.com  | no rule      | Labelled Needs reply, draft if enabled |

Mail is not lost while automation waits. Unread Inbox mail that arrived while Kinglet was closed,
while a usage limit paused automation, while no agent was signed in or while a triage turn failed is
triaged afterwards, up to 7 days back, in batches of 40. A run that Kinglet was closed during starts
again on the messages that are still there; a run you stopped yourself does not.

## New mail is sorted first

While **Triage new mail automatically** is on and a rule runs on new mail for the account, or the
new-mail notifications are **Smart**, new unread Inbox mail waits until automation is done with it:
triage answered without picking a rule, or the picked rule's run ended. It waits at most 60 seconds
after Kinglet stored it. Until then it is not listed or counted in the Inbox, The Feed, Paper Trail,
a sender's list or an account's inbox, and **Mark all as read** leaves it alone. Search, Snoozed,
Reply later, other folders and the agent still see it. Mail that automation will not touch (already
read, muted, screened out, older than 7 days) appears at once, and with triage off nothing waits.
Every window, the desktop app and linked devices show the same Inbox and counts.

| Example                                              | What you see                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| "This week in news" arrives; Newsletters archives it | Nothing in the Inbox, no unread count, no notification                |
| "Lunch on Friday?" arrives in the same sync          | Listed and announced as soon as triage answers                        |
| Two messages still wait                              | "Sorting 2 messages · They appear by 14:32" above the list, with Show |

The line names what holds the mail. At the deadline the mail is listed anyway and automation goes
on; the row keeps a badge until its run ends, at most 24 hours.

| Hold                             | Line                                   | Row badge          |
| -------------------------------- | -------------------------------------- | ------------------ |
| triage or another run still busy | "They appear by 14:32"                 | Sorting            |
| no agent signed in               | "No agent is signed in."               | No agent           |
| usage limit                      | "Paused: Weekly limit is 92% used."    | Paused             |
| last triage turn failed          | "The agent failed and will try again." | Agent error        |
| rule conversation waits for you  | "Newsletters waits for your approval." | Waits for approval |

**Show** lists the waiting mail on that window or device only, with its badge. It does not release
mail or change a notification.

Notifications:

- New mail is announced at most once, when it is released, from where it is then. Mail a rule
  moved, snoozed or marked read is not announced. A copy of one mailing in two accounts is
  announced once.
- Mail that arrived while Kinglet was closed, or that is announced more than 5 minutes after it was
  stored, is listed but not announced.
- Opening a notification finds the message where it is now. When a rule moved it afterwards, the
  message opens in its folder with "Moved to Archive by Newsletters"; when it is gone, Kinglet says
  "This message is no longer in Kinglet".

Other mail apps and the provider's own notifications are not held: they show new mail as soon as it
reaches the server, also mail a rule archives a few seconds later.

## Environments

Each profile is an environment: the server that syncs it and runs its agents. **Settings →
Environments** shows the one you are connected to, and the sidebar footer shows its name with a
status dot that opens the section.

| Field   | What                                                                                                                    |
| ------- | ----------------------------------------------------------------------------------------------------------------------- |
| Name    | Defaults to the computer's name (`scutil --get ComputerName`, else the host name without `.local`). Rename it in place. |
| Runs    | "In this app", "Background host" or "Standalone server" (`pnpm start`, the `kinglet` CLI).                              |
| Details | Version, system and how long the server has been running. No paths, ports or keys.                                      |
| Health  | Each account's last check and last successful sync, which agents are available, and what automatic triage is doing.     |

The identity is the profile's `userdata/profile-id` and the name lives in
`userdata/environment.json`, so both move with the data folder.

| Dot   | Status            | When                                                                                                     |
| ----- | ----------------- | -------------------------------------------------------------------------------------------------------- |
| Green | Working normally  | Everything else, also without accounts.                                                                  |
| Amber | Partly working    | An account's last sync failed, or automatic triage is held by the usage limits or an agent error.        |
| Red   | Needs attention   | An account needs a new sign-in or lost its mailbox, or automatic triage is on and no agent is available. |
| Grey  | Not connected yet | The app is connecting, signed out or lost its connection; the label says which.                          |

A retry in progress does not clear an account's last error. The last automatic triage counts from
the server's start.

### Linked devices

A second Mac or a browser on your tailnet can use a host's mail without its own server. The host
listens on a second loopback port (`4871` by default) that only answers through a
[Tailscale Serve](https://tailscale.com/kb/1312/serve) HTTPS address. Nothing is opened to the
internet.

| Step               | Where                                                                | What happens                                                                                             |
| ------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Turn on            | Host: **Settings → Environments → Remote access**                    | Enter the `https://<machine>.<tailnet>.ts.net` address and the port; copy the `tailscale serve` command. |
| Forward            | Host terminal                                                        | `tailscale serve --bg --https=443 http://127.0.0.1:4871`. Kinglet checks that the address reaches it.    |
| Ask to link        | Device: open the address, or **Kinglet → Connect to Existing Host…** | The device shows a 6-digit code.                                                                         |
| Approve            | Host: **Devices → Link a device**                                    | Type the code within 5 minutes. Five wrong codes close the window.                                       |
| Use                | Device                                                               | The Inbox opens. The session stays signed in until 90 days without use.                                  |
| Revoke or sign out | Host: **Devices**, or the device's own entry                         | Its connection closes within a second; other devices stay connected.                                     |
| Turn off           | Host: **Remote access**                                              | Every device connection closes; `tailscale serve --https=443 off` removes the forwarding.                |

| Permission  | Default | Allows                                                                                        |
| ----------- | ------- | --------------------------------------------------------------------------------------------- |
| `mail`      | always  | Reading, sending, archiving, labels, rules and settings as read-only, new-mail notifications. |
| `assistant` | off     | Assistant conversations, triage, rule runs, reply drafts and suggestions.                     |

Host-only actions (accounts, sign-ins, settings changes, agent access, remote access and devices)
are never available on a linked device; it shows "Managed on <name>" instead.

Limits:

- **Funnel:** requests through Tailscale Funnel are refused with 403 and reported in the Remote
  access block.
- **Port:** the remote port is never moved; a taken port is reported.
- **Revoking:** it cannot remove mail a device already received.
- **Copied profile:** a profile copied to another machine drops its linked devices and remote
  access setting and gets a new sign-in key. Agent access tokens keep working.
- **Desktop app:** connects to one saved host at a time and is matched by the host's environment
  id; it refuses to show mail from a different host at the saved address. Turn off Run in
  Background first.

### iPhone and iPad

An iPhone or iPad uses Kinglet as a linked device, best as an app on the Home Screen. Install
Tailscale on it and sign in to the same tailnet, then:

| Step    | Where                                                                             | What happens                                                                                                              |
| ------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Open    | Safari: the host's address, for example `https://home-mac.tailnet-example.ts.net` | The link screen says to add Kinglet to the Home Screen first. Chrome, Edge and Firefox use their own Share menu.          |
| Install | Safari: **Share → Add to Home Screen**                                            | The Kinglet icon appears on the Home Screen. A browser view inside another app can't do this; open the address in Safari. |
| Link    | The Kinglet app on the Home Screen                                                | Link this device opens with the name "Kinglet on iPhone" or "Kinglet on iPad". Approve the code on the host as above.     |
| Use     | The Kinglet app                                                                   | It opens without Safari's address bar and updates itself when the host is updated.                                        |

Link inside the installed app. A link made in Safari before adding the app may not carry over,
and a copied one ends at the next renewal with "Another Kinglet app on this device renewed this
link. Link this app on its own." Each install is its own device on the host. **Link in this browser
instead** keeps using Kinglet in the Safari tab.

The app belongs to the address it was added from. When the host's tailnet name changes, the old
icon reaches nothing: remove it, open the new address in Safari, add Kinglet again and link it.

| Without the host                      | What you see                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening the app                       | "Connecting…" until the host answers, then the Inbox.                                                                                           |
| Tailscale off, host asleep or stopped | Within 5 seconds "Kinglet is not reachable" with the host's name, the last contact and what to check. It retries every 30 seconds and on Retry. |
| Remote access off on the host         | The same screen, saying remote access is off.                                                                                                   |
| Signed out or revoked                 | Link this device; the app's cached files are deleted.                                                                                           |

The app caches only its own code and icons, never mail; without the host nothing can be read or
sent, and only a draft the host has not confirmed yet is kept (see [Drafts](#drafts)). New-mail
notifications are not offered on iPhone and iPad yet: the bell and the Settings switch are hidden
there.

| Window                                                        | Layout                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------- |
| iPhone, iPad in portrait, Split View or Slide Over            | Compact: one screen at a time, Mailboxes → list → message. |
| iPad in landscape, 13" iPad in portrait, any window ≥ 1024 px | The three panes of the desktop.                            |
| Desktop browser narrower than 600 px                          | Compact.                                                   |

| In the compact layout | How                                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------- |
| Back                  | The button at the top left, which never leaves Kinglet, Safari's Back or a swipe from the left edge.           |
| Message actions       | Archive, Delete, Reply, Reply later and More at the bottom of a message. Hold Reply for Reply all and Forward. |
| Row actions           | Hold a row for half a second for the same actions as the desktop's context menu.                               |
| Write                 | Compose fills the screen with Cancel and Send at the top, above the keyboard.                                  |
| Links                 | `#/message/<id>` opens that message where it is now.                                                           |

| Connection                           | What you see                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| A drop shorter than 2 seconds        | Nothing.                                                                                                     |
| After 2 seconds                      | "Reconnecting…" at the top. Archive, Delete, Send and the other changes are disabled; only draft saves wait. |
| After 10 seconds, or no network      | "Can't reach Home Mac · Last contact 14:32 · Retry". The mail on screen stays.                               |
| Back after more than 30 seconds away | The lists, counts and host health reload.                                                                    |

The device keeps the host's name and the time of the last contact (`kinglet.lastHost`) and its
unconfirmed drafts (`kinglet.drafts`), and forgets them on sign-out or revocation.

### Drafts

Compose, Reply and Focus & Reply save what you write on the host, so a reply started on the
iPhone can be finished on the Mac. **Drafts** in the sidebar (on a phone in Mailboxes) lists the
open drafts of all accounts with the device and time of the last save. The account's IMAP Drafts
folder is not used.

| When                                                    | What happens                                                                                   |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Typing                                                  | Saved 1 second after you stop, at least every 5 seconds. The status next to Send says "Saved". |
| Close, Esc, Cancel; Skip, Done, Snooze or Exit in Focus | Saved at once: "Draft saved" or "Reply kept in Drafts". Only **Delete draft** removes it.      |
| App to the background, Cmd+Q on the Mac                 | Saved at once. The Mac app waits up to 2 seconds for the host before it quits.                 |
| Reply to a message that has a draft reply               | The newest draft opens: "Continuing your draft from 14:32". Focus & Reply starts from it too.  |
| Kinglet ends with compose open, back within 24 hours    | Compose opens again with the draft.                                                            |
| Send                                                    | The host saves and sends in one step, also when the device disconnects, and never sends twice. |

A reply you open and close untouched makes no draft. The host keeps every save. When another
device changed, sent or deleted the draft meanwhile, your text becomes a new draft marked **Copy
from Jane's iPhone** (the device that saved it), and compose says why: "Changed on Home Mac
meanwhile. Your text is kept as a separate draft." Delete the one you don't want. An open draft
without unsaved changes follows the other device: "Updated on Jane's iPhone · 14:32".

Until the host confirms the latest text, the device keeps a copy in `localStorage` within about
300 ms of a change; the status reads "Saved on this iPhone". When the connection returns it saves
the copy and removes it. A device that is signed out or revoked loses copies it could not save.
When the host stopped during a send and cannot find the message in Sent, the draft says "Kinglet
stopped while sending this. Check Sent before sending it again."

Limits: 1,000 open drafts, 256 KB of text and 10,000 characters per address field or subject.
A sent or deleted draft is forgotten after 30 days; removing an account deletes its drafts.

## Mac app

Install: download `Kinglet-<version>-universal.dmg` from
[GitHub Releases](https://github.com/fgaens/kinglet/releases), open it and drag Kinglet to
Applications. The app starts its own server on a free `127.0.0.1` port, signs in to it by itself,
keeps data in `~/.kinglet` (or `$KINGLET_HOME`) and updates itself from GitHub Releases. Agent CLIs
(`claude`, `codex`) are found through your login shell's `PATH`.

### Run in background

**Kinglet → Run in Background** keeps sync, triage, rules and reply drafts going after you quit
the app and starts them again at login. It is off by default and needs a signed Kinglet in
Applications on macOS 13 or later.

| Step               | What happens                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Enable             | Kinglet registers `app.kinglet.desktop.host` as a login item. Approve it under **System Settings → General → Login Items & Extensions** if macOS asks. |
| Quit               | The window closes, the background host keeps running.                                                                                                  |
| Reopen             | The app attaches to the running host and shows the processed mail.                                                                                     |
| Restart to Update… | Appears once an update is downloaded. Stops the host, installs and starts both again. Ordinary Quit does not update.                                   |
| Retry Connection   | Clears the crash latch (three short-lived failures in a row stop automatic restarts) and starts the host again.                                        |
| Turn off           | Unregisters the login item, waits for the host to stop and runs the server inside the app again.                                                       |

One server owns a profile at a time. A second `pnpm start`, `kinglet` CLI or app on the same
`~/.kinglet` exits with "Kinglet profile already in use"; use another `KINGLET_HOME` for
development next to the background host. The host remembers the profile it was enabled with; to
move it, turn background operation off, reopen Kinglet with the new home and enable it there.

Limits: the host only runs while you are logged in and the Mac is awake. Agents use your
subscription while the app is closed. Desktop notifications need an open Kinglet window, and
alerts missed while it was closed are not replayed. To roll back to an older build, turn
background operation off first; profile data stays as it is.

Build locally:

```sh
pnpm desktop:dev    # build and run the app from apps/desktop/dist
pnpm desktop:dist   # universal .dmg + .zip in apps/desktop/release (unsigned without secrets)
pnpm --filter @kinglet/desktop icon   # regenerate build/icon.icns from assets/icon.svg
```

Unsigned builds get a new ad-hoc signature on every build, so macOS asks once per build for access
to the "Kinglet Safe Storage" keychain item; the window stays blank until you answer. Signed
releases keep their identity and don't ask again after updates.

Release:

1. Bump `version` in `apps/desktop/package.json` and merge to `main`.
2. Tag the merge commit `v<version>` and push the tag.
3. `release.yml` builds on macOS, signs and notarizes when the secrets below exist, and uploads
   the `.dmg`, `.zip` and `latest-mac.yml` to a draft release.
4. Review the draft and publish it; installed apps pick it up on their next update check.

Repository secrets (unsigned builds still work without them, but cannot auto-update):

| Secret                        | Use                                                   |
| ----------------------------- | ----------------------------------------------------- |
| `CSC_LINK`                    | Developer ID Application certificate, base64 `.p12`   |
| `CSC_KEY_PASSWORD`            | Password of that `.p12`                               |
| `APPLE_API_KEY`               | App Store Connect API key, contents of the `.p8` file |
| `APPLE_API_KEY_ID`            | Key ID of that API key                                |
| `APPLE_API_ISSUER`            | Issuer ID of that API key                             |
| `APPLE_ID`                    | Alternative to the API key: Apple ID                  |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password for that Apple ID               |
| `APPLE_TEAM_ID`               | Team ID for that Apple ID                             |
| `GOOGLE_CLIENT_ID`            | Google OAuth client id built into the app (optional)  |
| `GOOGLE_CLIENT_SECRET`        | Client secret of that Google OAuth client             |

The Google client is built into the app at build time and is not part of the source. For a local
build, set `KINGLET_BUILTIN_GOOGLE_CLIENT_ID` and `KINGLET_BUILTIN_GOOGLE_CLIENT_SECRET` when
running `pnpm desktop:dist`.

## License

[MIT](LICENSE)
