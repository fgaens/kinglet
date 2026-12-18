## Context

The [background host](../add-background-mail-host/design.md) creates `userdata/profile-id` under
the profile lock for every server mode, through `lockProfile` in
[apps/host/profile.ts](../../../apps/host/profile.ts). The desktop checks that file before it
attaches. The server reports only the version, data directory and start time through
`server.getInfo`. Health data already exists, but it is scattered, and some of it changes in ways
a status display must not copy.

| Source | Where | Problem for a status display |
| --- | --- | --- |
| Account sync | `Account.syncStatus` in [contracts](../../../packages/contracts/src/mail.ts) | Each retry sets `syncing`, which drops the error and the last success. The worker stops for good on `signInRequired` and `notFound`. |
| Agents | `agents.providers`, cached 30 s | Each refresh runs `claude --version` and `claude auth status`. |
| Automation | `step` in [MailAutomation](../../../apps/server/src/agents/MailAutomation.ts), run once per account in turn | `"held"` has three causes: no provider, a usage pause, and an `unavailable` turn or a failed turn below `TRIAGE_ATTEMPTS`. It is only logged. `firstAvailable` runs only when candidates exist. |
| Rules | `runOnNewMail` only enqueues in `AgentThreads` | Run progress is not observable from automation. |

## Goals / Non-Goals

**Goals:** one authenticated read model of the environment that later phases can reuse.
Pairing shows the same identity and name, remote clients show the same health, and the
mobile client renders the same footer. No change to which mail is processed or when.

**Non-Goals:** see the [proposal](proposal.md). This change adds no remote routes, discovery
endpoint, device registry, rule-run progress or offline history.

## Decisions

### Reuse the profile identity, detect copies in pairing

One identity per profile avoids a second file that could drift from the one the desktop already
checks. The identity belongs to the data, so it moves with a migration to a Mac mini.

A copied data directory also copies the sign-in key, and later it will copy device sessions.
Phase 3 must tell the original from the copy. It will add an `instanceId` that `lockProfile`
rotates when the stored machine fingerprint changes, and bind device sessions and keys to it.
This change does not add it, because nothing would use it yet. Profiles copied before phase 3
have no device sessions to protect. On phase 3's first start, the current machine becomes the
baseline. Alternative considered: a separate environment identifier in the settings file.
Rejected, because resetting `settings.json` would silently create a new environment.

The entry that takes the lock passes the identity into `ServerConfig`. Both `bin.ts` and
`managed.ts` do this. Test layers then work without a lock, and the server never reads the file
twice. `profileAt` names the file in its error when the identity is malformed.

### Store the name in its own file

`userdata/environment.json` holds `{ "name": string }` and is written atomically with mode 0600.
A missing, corrupt or invalid file means the default name. Keeping it out of `settings.json`
leaves `ServerSettingsPatch` and the `server-settings` spec unchanged. It also makes
`environment.rename` the only way to write it. On macOS the default comes from
`scutil --get ComputerName`, read once at startup with a two-second timeout. Otherwise, the
default is `os.hostname()` without `.local`.

### Run mode is descriptive and not inherited

`managed.ts` calls `serve({ runMode: "background" })` in its own process. The desktop child gets
`KINGLET_RUN_MODE=app` in its environment. `bin.ts` reads and deletes that variable before
loading any layer, because agent CLIs inherit `process.env`. Access, binding and the lock never
depend on the mode. A spoofed value can mislabel a server, but it cannot open one up.

### Health follows completed outcomes, not transient states

- **Accounts:** an additive migration adds `last_synced_at`, `last_error` (JSON) and `last_pass_at`
  to `accounts` and backfills them from `sync_status`. `MailSync` writes them through a dedicated
  `MailStore.recordPass` at the end of each pass, next to the existing `setSyncStatus`. A
  `syncing` status therefore never clears the last error. Re-sign-in resets `sync_status`, but
  leaves `last_synced_at` as it was.
- **Automation:** `MailAutomation` records the outcome of each account's `step` in a
  `SubscriptionRef<Map<AccountId, Hold | null>>`. The reason is `noAgent` (no provider),
  `usageLimit` (pause text) or `agentError` (an `unavailable` or failed turn). `working` is set
  around `triage.newMail` only. `lastTriageAt` is set when that call succeeds. A skip after
  three failures does not count. `MailAutomation` only reports this state, and its decisions
  stay the same. Account removal deletes its entry.
- **Agents and `noAgent` attention:** derived from the provider list and `assistant.autoTriage`,
  so the status is `attention` even before mail arrives.
- **Overall status:** a pure function with a table test. Severity is
  `attention` > `degraded` > `ok`, and `noAgent` > `agentError` > `usageLimit` when merging holds.

### One stream, refreshed only while watched

The `Environment` service combines the identity, name, run mode, start time, accounts from
`MailEvents`, the automation ref and agents into `{ description, health }`. Each subscriber
gets the current value first. After that it gets only values that differ structurally from the
previous one, debounced by one second. The service refreshes agents on discovery's existing cache
interval, and only while the stream has at least one subscriber. A background host with no
client starts no CLI for it. `environment.get` reads the cached provider list. On a cold cache
it runs one discovery, like Settings → Assistant does.

### RPCs

| RPC | Payload | Result |
| --- | --- | --- |
| `environment.get` | none | `{ description, health }` |
| `environment.events` | none | stream of `{ description, health }` |
| `environment.rename` | `{ name: string \| null }` | `description`, or `EnvironmentError` |

`server.getInfo` stays unchanged for About. The three RPCs use the existing `/ws` group, behind
the same sign-in key, host guard and origin checks. A contract test asserts the exact keys of the
description: `id`, `name`, `version`, `runMode`, `os`, `arch`, `startedAt`.

### Web

Add `environments` to the Connections group after Agent access. A `useEnvironment` hook
subscribes once at the app root, and the footer and the section share it. The RPC client's
connection state (`connecting`, `signedOut`, `disconnected`) drives the grey dot. Inline rename
follows the account display-name pattern.

### Roadmap

The [idea](../../ideas/linked-mail-host.md) listed saved routes under this phase. They move to
pairing, where a second route first exists.

## Risks / Trade-offs

- **Copies share an identity until phase 3.** Nothing remote exists yet, and the sign-in key was
  already copied with the profile in phase 1.
- **The name is personal data.** It reaches only clients that can sign in, which can already read
  all mail. The description has no separate computer field, so a rename hides the owner's name.
- **Agent availability can lag** by up to the discovery interval. Settings → Assistant keeps its
  manual refresh.
- **`lastTriageAt` resets on restart.** The section labels it "since the host started".
  Processed-mail delivery will record runs durably.

## Migration Plan

One additive accounts migration with a backfill, and one new optional file. A downgrade ignores
both. Nothing changes in the lock, the socket protocol, the settings file or the desktop
preferences.
