# Product

Kinglet is an AI-native mail client. It works on your own mail accounts and uses your own agent subscription; there is no Kinglet account and no Kinglet cloud.

## Who it is for

| User                                                                                                                                                        | Evidence                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Someone with one or more personal or work mailboxes on Gmail, Outlook / Microsoft 365, iCloud or any IMAP server                                            | `openspec/config.yaml`, [mail-accounts](../openspec/specs/mail-accounts/spec.md) |
| Who already pays for Claude Code or Codex and has the CLI installed and signed in                                                                           | [agent-providers](../openspec/specs/agent-providers/spec.md)                     |
| Who runs the server on their own Mac (app, background host or `pnpm start`) and optionally reads mail from a second Mac, iPhone or iPad on the same tailnet | README "Mac app", "Linked devices"                                               |
| Who also wants their own agents (Claude Code, Codex in a terminal) to work on their mail                                                                    | [agent-access](../openspec/specs/agent-access/spec.md)                           |

## Problems it solves

| Problem                                                  | How Kinglet answers it                                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| The inbox mixes people, newsletters and receipts         | Sender destinations (Inbox, The Feed, Paper Trail) and the Screener for first-time senders                                             |
| New mail needs sorting before it is worth a notification | Automatic triage labels new mail; rules written in plain language act on it; mail is listed and announced after sorting (60 s at most) |
| Replies get forgotten                                    | Reply later, Snoozed, Waiting for reply with follow-up reminders, automatic reply drafts                                               |
| An assistant that acts on mail is risky                  | Changes go through MCP tools with approval or an access level (Read only, Triage, Clean up); rules and external tokens never send      |
| Agent subscriptions run out silently                     | Usage limits overview; automation pauses and says why                                                                                  |
| Mail on the phone without another server or cloud        | Linked devices over Tailscale Serve; the Home Screen app caches code, never mail                                                       |

## Capability map

Each row links to `openspec/specs/<capability>/spec.md`.

### Mail

| Capability                                                     | What it defines                                                                                                 |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [mail-accounts](../openspec/specs/mail-accounts/spec.md)       | Connecting accounts (app password or OAuth sign-in), discovery of server settings, credential handling, removal |
| [mail-sync](../openspec/specs/mail-sync/spec.md)               | Local copy of folders and recent headers, incremental updates, sync status, OAuth access tokens                 |
| [mail-reading](../openspec/specs/mail-reading/spec.md)         | Folder navigation, message list, reader, safe HTML rendering, read aloud, linked work items                     |
| [mail-search](../openspec/specs/mail-search/spec.md)           | Search in stored mail and on the mail server, scopes and filters                                                |
| [mail-actions](../openspec/specs/mail-actions/spec.md)         | Read and flag state, moving between folders, delete                                                             |
| [mail-compose](../openspec/specs/mail-compose/spec.md)         | Write, reply, forward, Markdown, sending                                                                        |
| [mail-signatures](../openspec/specs/mail-signatures/spec.md)   | Per-account signature and where the composer places it                                                          |
| [mail-unsubscribe](../openspec/specs/mail-unsubscribe/spec.md) | Reading `List-Unsubscribe`, one-click request, unsubscribe mail, unsubscribe page                               |

### Organising and follow-up

| Capability                                                           | What it defines                                                                      |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [sender-destinations](../openspec/specs/sender-destinations/spec.md) | Routing a sender's mail to Inbox, The Feed or Paper Trail                            |
| [screener](../openspec/specs/screener/spec.md)                       | Holding back first-time senders until allowed or denied                              |
| [mail-triage](../openspec/specs/mail-triage/spec.md)                 | Agent labels per message (reply, action, read, updates, promotions) and list filters |
| [mail-rules](../openspec/specs/mail-rules/spec.md)                   | Plain-language rules an agent carries out on chosen folders or on new mail           |
| [mail-mute](../openspec/specs/mail-mute/spec.md)                     | Muting a conversation                                                                |
| [mail-snooze](../openspec/specs/mail-snooze/spec.md)                 | Hiding a message until a chosen time                                                 |
| [reply-later](../openspec/specs/reply-later/spec.md)                 | The pile of conversations still to answer, with drafts and Focus & Reply             |
| [mail-follow-ups](../openspec/specs/mail-follow-ups/spec.md)         | Reminders for sent mail without a reply                                              |
| [notifications](../openspec/specs/notifications/spec.md)             | New-mail and assistant notifications, sender exceptions, watched conversations       |

### Assistant and agents

| Capability                                                                 | What it defines                                                         |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [agent-providers](../openspec/specs/agent-providers/spec.md)               | One adapter interface over the installed Claude and Codex CLIs          |
| [assistant-threads](../openspec/specs/assistant-threads/spec.md)           | Persistent assistant conversations, approvals, questions, queue, export |
| [assistant-suggestions](../openspec/specs/assistant-suggestions/spec.md)   | One-click prompts for the open message                                  |
| [assistant-automation](../openspec/specs/assistant-automation/spec.md)     | What runs unasked on new mail: triage, reply drafts, catch-up           |
| [assistant-instructions](../openspec/specs/assistant-instructions/spec.md) | Standing instructions that reach every agent turn                       |
| [writing-style](../openspec/specs/writing-style/spec.md)                   | Learning the user's writing style from sent mail                        |
| [mail-mcp](../openspec/specs/mail-mcp/spec.md)                             | The mail tools exposed over MCP, authentication, approval for changes   |
| [agent-access](../openspec/specs/agent-access/spec.md)                     | Access tokens and levels for the user's own external agents             |
| [usage-limits](../openspec/specs/usage-limits/spec.md)                     | Subscription usage limits and pace                                      |

### Runtime and clients

| Capability                                                   | What it defines                                                             |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| [server-runtime](../openspec/specs/server-runtime/spec.md)   | Process start, data directory, migrations, local-only listener, sign-in key |
| [server-settings](../openspec/specs/server-settings/spec.md) | Stored settings, defaults, reading and updating them                        |
| [app-shell](../openspec/specs/app-shell/spec.md)             | The web client's frame and connection to the server                         |
| [settings](../openspec/specs/settings/spec.md)               | The Settings overlay and its sections                                       |
| [desktop-app](../openspec/specs/desktop-app/spec.md)         | The packaged macOS app: bundled server, window, menus, updates              |

Environments, background host, linked devices, the Home Screen app and host drafts are implemented and described in the README, but their spec deltas still live in `openspec/changes/` (for example `add-device-pairing`, `add-mobile-web-client`, `add-host-drafts`) and are not yet in `openspec/specs`.

## Stated limits and non-goals

The repo has no product-wide non-goals list. Each change proposal carries its own `## Non-goals` (`openspec/changes/*/proposal.md`). Limits the README states:

| Limit                                                                                            | Source                                            |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| No access token and no rule can send mail or delete mail already in Trash                        | README "Mail for your own agents", "Rules"        |
| A rule run never asks the user anything; it skips what is unclear                                | README "Rules"                                    |
| Remote access is never opened to the internet; Tailscale Funnel requests are refused             | README "Linked devices"                           |
| Account setup, sign-ins, settings changes, agent access, remote access and devices are host-only | README "Linked devices"                           |
| The Home Screen app never caches mail; without the host nothing can be read or sent              | README "iPhone and iPad"                          |
| No new-mail notifications on iPhone and iPad yet                                                 | README "iPhone and iPad"                          |
| The account's IMAP Drafts folder is not used                                                     | README "Drafts"                                   |
| Kinglet does not run `tailscale` or change network configuration                                 | `openspec/changes/add-device-pairing/proposal.md` |
| The desktop app is macOS only; the background host needs macOS 13 or later                       | README "Mac app"                                  |

## Open questions

- No native iOS or Android app is in the repo; "mobile" is the web client as a Home Screen app.
- `openspec/config.yaml` names the Gmail API and Microsoft Graph, while the code routes every provider through the IMAP adapter (`apps/server/src/mail/MailProviders.ts`). Which is the intended direction is not stated.
