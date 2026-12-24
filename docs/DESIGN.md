# Design

## Components

```mermaid
flowchart LR
  subgraph Clients
    Web["Browser: apps/web"]
    Mac["Mac app: apps/desktop (Electron)"]
    Device["Linked device: second Mac, iPhone, iPad"]
    Ext["External agent: Claude Code or Codex in a terminal"]
  end

  subgraph Server["apps/server, one process per profile"]
    Local["Local listener 127.0.0.1:4870<br/>/ws, /api/session, /mcp, /oauth/callback, static web"]
    Remote["Remote listener 127.0.0.1:4871<br/>/ws, /api/pair, /api/device, static web"]
    Rpc["RPC handlers (KingletRpcs)"]
    Mail["Mail services: sync, store, compose, arrivals"]
    Agents["Agent services: threads, triage, rules, drafts"]
    Mcp["MCP mail tools"]
    Db[("SQLite: userdata/kinglet.sqlite")]
    Secrets[("secrets/ files")]
  end

  Cli["Agent CLI: claude (Agent SDK), codex app-server"]
  Imap["Mail server: IMAP + SMTP"]
  Idp["Google, Microsoft OAuth"]
  Ts["Tailscale Serve (HTTPS)"]

  Web -- "WebSocket RPC, sign-in key" --> Local
  Mac -- "spawns or attaches, then loads the web client" --> Local
  Device -- "HTTPS" --> Ts --> Remote
  Ext -- "HTTP MCP, access token" --> Local
  Local --> Rpc
  Remote -- "DeviceRpcs: no local RPCs" --> Rpc
  Rpc --> Mail
  Rpc --> Agents
  Agents -- "spawn per turn" --> Cli
  Cli -- "HTTP MCP, per-turn token" --> Local
  Local --> Mcp --> Mail
  Mail --> Db
  Agents --> Db
  Mail --> Secrets
  Mail -- "imapflow, nodemailer" --> Imap
  Mail -- "token endpoint" --> Idp
```

| Component      | Code                                                               | Talks to                    | How                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------ | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server         | `apps/server/src/main.ts`                                          | everything                  | Effect layers; `HttpRouter` on `KINGLET_HOST:KINGLET_PORT` (default `127.0.0.1:4870`)                                                                                                              |
| RPC            | `packages/contracts/src/rpc.ts`, `apps/server/src/rpc/handlers.ts` | web client                  | effect/rpc over WebSocket `/ws`, JSON serialization                                                                                                                                                |
| Web client     | `apps/web/src`                                                     | server                      | `RpcClient` (`rpc/client.ts`), effect atoms in `state/`                                                                                                                                            |
| Mac app        | `apps/desktop/src`                                                 | server                      | spawns the server as a child, or attaches to the background host over a Unix control socket (`hostClient.ts`, `apps/server/src/hostControl.ts`), then opens the sign-in link in a sandboxed window |
| Linked device  | `apps/web/src/rpc/device.ts`, `apps/server/src/remote`             | server                      | second loopback listener behind Tailscale Serve; cookie session; a subset of the RPC group                                                                                                         |
| MCP            | `apps/server/src/agents/mcp`                                       | agent CLIs, external agents | HTTP MCP on `/mcp` of the local listener, bearer token                                                                                                                                             |
| Agent adapters | `apps/server/src/agents/claude`, `apps/server/src/agents/codex`    | `claude`, `codex`           | Claude Agent SDK `query`; `codex app-server` JSON-RPC over stdio                                                                                                                                   |
| Mail adapter   | `apps/server/src/mail/imap`, `apps/server/src/mail/smtp`           | mail servers                | imapflow (IMAP, IDLE), nodemailer (SMTP); password or OAuth access token                                                                                                                           |

## Data flow: mail sync

One worker per account (`apps/server/src/mail/MailSync.ts`).

```
start(account)
  └─ worker loop
       ├─ watchInbox: IMAP IDLE ──(debounce 1 s)──▶ queue
       ├─ syncPass
       │    1. credentials: password from secrets/<accountId>, or OAuth access token from the refresh token
       │    2. list folders ─▶ MailStore.replaceFolders ─▶ event MailboxesChanged
       │    3. per synced folder: headers (first window 500) ─▶ SQLite ─▶ event MessagesChanged
       │    4. inbox: fetch bodies of the newest 50 without a body
       │    5. sync status idle / error ─▶ event AccountsChanged
       └─ wait: 5 minutes, or the queue (IDLE, manual "sync now"), or backoff 10–300 s after a failure
```

After a pass, new unread Inbox mail goes through arrivals before it is shown:

| Step    | Service                                            | Result                                                                                                         |
| ------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Record  | `mail/MailArrivals.ts` (`mail_arrivals`)           | The message is stored but held when triage, a new-mail rule or Smart notifications will handle it              |
| Sort    | `agents/MailAutomation.ts`, `agents/MailTriage.ts` | Triage labels a batch of at most 40, may pick one rule per message, starts a rule run, or queues a reply draft |
| Release | `notifications/MailDelivery.ts`                    | The message is listed and announced once, 60 s after storing at the latest                                     |
| Push    | `mail/MailEvents.ts`, `notifications/Notifier.ts`  | Clients receive `mail.events` and `notifications.events` streams and reload the affected lists                 |

The web client never talks to a mail server; it reads lists and bodies through RPC (`messages.list`, `messages.get`).

## Data flow: agent run

Interactive thread (`apps/server/src/agents/AgentThreads.ts`):

```
web: threads.send(text, context message)
  └─ server
       1. prompt = optional <email> context + <conversation> history + user text   (agents/prompts.ts)
       2. system prompt = base + writing style + standing instructions
       3. AgentMcp.endpointFor(thread): random bearer token, valid for this turn
       4. adapter.runTurn: Claude SDK query / codex app-server, cwd ~/.kinglet/agent-workspace,
          only MCP server "kinglet", built-in tools off
       5. agent calls a mail tool ─▶ POST /mcp ─▶ McpAuth ─▶ MailTools handler
            read tools: answer at once
            change or send: Approval item ─▶ web shows it ─▶ threads.respond ─▶ tool runs or fails
       6. stream events ─▶ thread_items in SQLite ─▶ agent.events ─▶ web
```

| Kind of run                                                            | Started by          | Tools                                                                                      | Approval                                   | Can send mail                         |
| ---------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------ | ------------------------------------- |
| Thread, "Ask before acting"                                            | user                | all mail tools                                                                             | per change, in the conversation            | yes, after approval                   |
| Thread, "Full access"                                                  | user picks the mode | all mail tools                                                                             | none                                       | yes                                   |
| Rule run (manual or on new mail)                                       | user or triage pick | mail tools up to the rule's level, changes only inside the run's folders/dates or messages | none; `ask_user` and approvals are refused | no                                    |
| One-shot turn (triage, reply draft, sender suggestions, writing style) | automation or user  | none (`mcp: null`)                                                                         | n/a                                        | no; the answer is parsed text or JSON |
| External agent                                                         | the user's own CLI  | mail tools up to the token's level                                                         | none in Kinglet                            | no                                    |

## Where state lives

Home is `~/.kinglet`, or `$KINGLET_HOME` (`./.kinglet-dev` under `pnpm dev`).

| State                                                                                                                     | Location                                                                  | Notes                                                                       |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Accounts, folders, message headers and bodies, threads, triage, senders, rule picks, drafts, devices, access-token hashes | `userdata/kinglet.sqlite`                                                 | Migrations in `apps/server/src/persistence/migrations.ts`, applied at start |
| Mail passwords, OAuth refresh tokens, Google client secret, app sign-in key                                               | `secrets/<key>`                                                           | One file per secret, `apps/server/src/secrets/SecretStore.ts`               |
| Environment identity and name                                                                                             | `userdata/profile-id`, `userdata/environment.json`                        | Move with the data folder                                                   |
| Agent working directory                                                                                                   | `agent-workspace/`                                                        | `cwd` of every agent turn                                                   |
| Agent session state                                                                                                       | the CLI's own storage                                                     | Kinglet keeps only `providerSessionId` to resume                            |
| Pending approvals, questions, per-turn MCP tokens, pairing requests, OAuth logins in progress                             | server memory                                                             | Lost on restart                                                             |
| Sign-in key in a browser                                                                                                  | `localStorage["kinglet-key"]`                                             | `apps/web/src/rpc/session.ts`                                               |
| Linked device session                                                                                                     | `Secure; HttpOnly; SameSite=Strict` cookie; hash in `devices` table       | `apps/server/src/remote/RemoteRoutes.ts`                                    |
| Linked device extras                                                                                                      | `localStorage`: `kinglet.lastHost`, `kinglet.drafts` (unconfirmed drafts) | Cleared on sign-out or revocation                                           |
| Home Screen app                                                                                                           | service worker cache of code and icons                                    | Never mail (`apps/web/src/worker/serviceWorker.ts`)                         |
| Background-host selection, port and failure latch                                                                         | `~/Library/Application Support/app.kinglet.desktop.host/`                 | `apps/host/profile.ts`                                                      |

## Key design decisions

| Decision                                                                                                                                        | Evidence                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Bring your own subscription: the server drives installed CLIs instead of calling a model API                                                    | `apps/server/src/agents/claude/ClaudeAdapter.ts`, `apps/server/src/agents/codex/CodexAdapter.ts`, `openspec/specs/agent-providers` |
| Agents reach mail only through MCP tools; the same toolkit serves threads, rule runs and external agents, told apart by the caller              | `McpCaller` in `apps/server/src/agents/mcp/MailTools.ts`                                                                           |
| One contracts package for schemas and the RPC group; server and web share types, no code generation                                             | `packages/contracts/src/rpc.ts`                                                                                                    |
| Every RPC is classified `local`, `mail` or `assistant`; the type checker rejects an unclassified RPC, and the device RPC group omits local ones | `packages/contracts/src/rpcAccess.ts`                                                                                              |
| Local-first: SQLite is the read model for clients; the mail server stays the source of truth for mail                                           | `openspec/specs/mail-sync`, `openspec/specs/server-runtime`                                                                        |
| All providers go through one IMAP/SMTP adapter; Gmail and Microsoft differ only in OAuth credentials                                            | `apps/server/src/mail/MailProviders.ts`, `apps/server/src/oauth/providers.ts`                                                      |
| One server owns a profile; a second one exits with "Kinglet profile already in use"                                                             | `apps/host/profile.ts`, `apps/server/src/bin.ts`                                                                                   |
| The server runs from TypeScript source (Node >= 24), no build step                                                                              | `apps/server/package.json` (`build` only echoes)                                                                                   |
| Remote access is a second loopback listener, published only through Tailscale Serve                                                             | `apps/server/src/remote/RemoteListener.ts`, `remoteGuard.ts`                                                                       |
| Drafts are stored on the host, not in the IMAP Drafts folder, with versions for conflict handling                                               | `apps/server/src/mail/DraftStore.ts`, README "Drafts"                                                                              |
| New mail is sorted before it is shown or announced, with a deadline                                                                             | `apps/server/src/notifications/MailDelivery.ts`, README "New mail is sorted first"                                                 |
| Sender destinations and the Screener are local views; server folders stay unchanged unless the user opts in to moving screened-out mail         | `apps/server/src/mail/MailDestinations.ts`, `MailScreener.ts`                                                                      |
| Email HTML is sanitized and shown in a sandboxed iframe with remote content blocked until asked                                                 | `apps/web/src/lib/sanitizeEmail.ts`, `apps/web/src/components/mail/EmailBody.tsx`                                                  |

## UI design principles

From `design/ux-review/README.md` (a review of the web client, verified on 23 December 2026):

| Principle                                                                      | Example                                                                                                        |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Controls must fit their container                                              | The reader toolbar sizes to its pane; low-priority actions move into a keyboard-accessible More menu           |
| Stable positions for frequent actions; keep Delete away from buttons that move | Reply, Archive, Reply later, Ask and More keep their place when the Assistant pane opens                       |
| Never lose unsaved edits                                                       | Instruction and writing-style drafts survive switching Settings sections; Save, Discard, Keep editing on close |
| One sender, one set of controls                                                | Sender options beside From and Settings → Senders share the same controls and stay in sync                     |
| One place for automatic work                                                   | Settings → Automation holds triage, drafts and rules, and shows what depends on triage                         |
| Say why automation is blocked, with the next action                            | "Drafts paused · Sign in to an agent", "Automation paused · Usage limit"                                       |
| Explain interacting settings where they are set                                | "Muted. New replies are marked read and archived."                                                             |
| Group the sidebar by intent                                                    | Mail, Follow-up, Screening, Accounts                                                                           |
| Keep separate views when they answer different questions                       | Reply later (I owe a reply), Snoozed (I chose a time), Waiting (someone owes me)                               |
| Test labels before renaming                                                    | First-click tests; four of five unaided completions as pilot target                                            |

Layout: compact (one screen at a time) below 600 px, and below 1024 px on touch devices; otherwise three panes (`COMPACT_QUERY` in `apps/web/src/lib/layout.ts`).

## Open questions

- The specs for environments, background host, pairing, mobile client and host drafts are still in `openspec/changes/`; their code is on `main`.
- `apps/host` has no `package.json`; server and desktop import it by relative path.
