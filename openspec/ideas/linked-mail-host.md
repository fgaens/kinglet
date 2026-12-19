# A linked mail host for Kinglet

Design discussion · Each increment has its own OpenSpec proposal.

**Run one Kinglet server for a mail profile. Pair the Mac, iPhone and iPad with it.** The server
keeps syncing and running agents when every client is closed. Edit a rule once on the Mac and the
next message uses it, even if the Mac is asleep and the host is a different machine.

## Delivery order

1. **Background host** *(done)* keeps the existing profile running after Quit. The first increment
   ends with a local desktop reconnecting to that host.
2. **Host environments** *(done)* gives each host a stable identity, a name and a health summary. Keep
   remote mail access closed until device authentication is in place.
3. **Device pairing** *(done; tailnet verification pending)* saves routes and lets a second device connect over a private HTTPS route.
   It detects copied profiles and gives the user a way to revoke a device.
4. **Processed mail delivery** *(done; verification on a background host with a paired browser
   pending)* coordinates visibility and notification decisions with the actual outcome of each
   automation run.
5. **Mobile web client** *(done; real-device verification pending)* makes that Inbox usable on
   iPhone and iPad, in three changes: the triage reason and suggested reply in the reader, the
   compact client, and the Home Screen app.
6. **Drafts on the host** *(done; real-device verification pending)* saves a draft on the host while the user types and when the app goes to
   the background, so iOS ending the app loses nothing and a reply started on the iPhone can be
   finished on the Mac. The phone keeps its own copy only while it cannot reach the host. Copying
   drafts to the account's IMAP Drafts folder comes later.
7. **Mobile push** sends alerts when the client is closed. This completes the private pilot.
8. **Kinglet Connect** adds managed discovery and connectivity for users without a private
   network.
9. **Native Apple clients** can reuse the same host and authorization model.

## What the user experiences in the private pilot

1. On an always-on Mac, choose **Kinglet → Run in Background**. Give the host a name
   such as *Home Mac*. Confirm that mail sync and the signed-in agent work under the background
   service's user account.
2. On the iPhone, open the host's private HTTPS address and add Kinglet to the Home Screen.
   Open the installed app, choose **Link device**, approve the matching code on the host and opt
   into notifications. Repeat for the iPad. Each device has its own access and alert switch.
3. Two messages arrive with both apps closed. A rule archives a newsletter. A colleague asks to
   reschedule lunch. Kinglet shows one alert. Tap it to see **Needs reply**, the reason and the
   suggested draft if ready. Open the Mac later and find the same result and rule history.
4. Open Kinglet during processing and see **Sorting 2 messages**. The newsletter never flashes
   in the linked Inbox if the rule finishes in time. A slow agent cannot hide mail indefinitely.

**Where the guarantee ends.** The provider has already accepted the mail. Kinglet can order its
own Inbox, badges and alerts. Apple Mail, Gmail and Outlook can still show the original message
first. For a quiet phone, test Kinglet delivery before silencing duplicate alerts in other apps.
Those alerts will **not** automatically come back if the host goes offline. IMAP moves and flags
are visible to other mail clients. Kinglet's reasons, destinations and AI drafts stay in Kinglet.

## What to borrow from T3 Code

[T3 remote access](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md)
separates the machine doing the work from the devices using it. It supports direct pairing and
account-based discovery. Its [Connect service](https://github.com/pingdotgg/t3code/blob/main/infra/relay/README.md)
handles discovery, credentials and push while ordinary API traffic goes to the selected host.

Use the direct pairing model first. Give the host a stable identity independent of its address.
A device remembers the host, a verified route and its own session. For a private pilot, use
[Tailscale Serve](https://tailscale.com/kb/1312/serve) with HTTPS on the user's private network.
Both devices need network access to open mail away from home. A QR code helps discover the
address. It cannot make a sleeping Mac reachable.

Later, if requiring a VPN gets in the way, add account-based discovery, device approval and a
managed outbound tunnel. Keep the same host API. Document where TLS terminates before offering
that route. A tunnel operator that can decrypt traffic can read mail. Hosting the agents or
replicating mail to a Kinglet cloud would be a separate product decision.

## One owner for mail and automation

The [server](../../apps/server/src/main.ts) already composes mail, agent and notification services.
[Electron](../../apps/desktop/src/main.ts) starts and stops its own copy. The first change is process
ownership. Keep local-only mode as the default. In linked mode run the server independently, for
example as a per-user macOS LaunchAgent, and let Electron attach. Quitting the UI leaves it running.
Test restart after login, CLI discovery and authentication. A logged-out or sleeping Mac may be
unavailable. Use an always-on machine for continuous service.

- The host owns the profile's SQLite database, settings, prompts, mail credentials, CLI sessions,
  rule queues, usage checks and drafts. Normal provider and configured AI traffic still leaves
  the host. Pairing never copies those credentials to a phone.
- On the host, Electron attaches over loopback. On a second Mac, choose **Connect to existing
  host** before starting any local server. Pair it like a phone. To edit rules remotely, grant
  a separate desktop permission for reading and updating automation settings. Check the settings
  revision on save so two windows cannot silently overwrite one another. Keep provisioning and
  device approval local in the pilot.
- Acquire an exclusive profile lock **before** migration or sync. Clients never start a replacement
  server on disconnect. A lock protects one machine only. For a move to a Mac mini, stop and
  disable the old service, take a consistent backup, transfer the profile securely, rotate access
  keys, reauthenticate as needed and verify the new host before reconnecting clients. Never sync
  a live database between machines. Rollback also requires stopping the active owner first.
- Start on the existing Mac to avoid migration. Another machine needs its own agent sign-in and
  mail setup. [OAuth](../../README.md#sign-in-with-googlemicrosoft) currently returns to loopback
  on the host. Keep sign-in there for the pilot. An unattended Linux install needs a tested
  callback path and service setup before it becomes a supported option.

## When mail is ready

Today [Notifier](../../apps/server/src/notifications/Notifier.ts) and
[MailAutomation](../../apps/server/src/agents/MailAutomation.ts) independently consume mail changes.
Smart alerts can reuse [triage](../../apps/server/src/agents/MailTriage.ts) results, but a label says
nothing about whether a [rule](../../apps/server/src/agents/MailRules.ts) finished. A rule can be
queued behind another run. Delaying push alone also leaves the raw Inbox visible on refresh.

Propose an **After processing** option for linked clients. Leave ordinary desktop behavior and
[existing notification preferences](../specs/notifications/spec.md) available. Use a
single server decision for the linked Inbox, unread count, deep links and push.

| What happened | Linked Inbox and alerts |
| --- | --- |
| New, eligible unread mail | Record it as pending when sync stores the headers. Show a processing count. Never mark it read by prefetching. |
| No rule matched | Release after triage. If automatic drafting is enabled for a reply, wait for the draft within the same time budget. Never send automatically. |
| A rule matched | Wait for that specific run to finish, then check each message's actual location, flags and destination. Suppress stale alerts for archived, trashed, snoozed or read mail. |
| No automation applies | Route immediately. Smart alerts may still need a label under the existing policy. A mute or the Screener can still suppress an alert. |
| Agent unavailable, paused or slow | At most 60 seconds after the host first sees the message, release any still-visible mail with its actual status. Apply normal preferences, including Smart's fallback for a missing label. |
| Processing finishes late | Refresh the row or remove it if moved. Never generate a second new-mail alert for the same arrival. |

The 60 seconds are a proposed **total** budget, borrowing the existing Smart timeout. They include
queue time and exclude provider sync and push delivery. A user can choose **Show pending** sooner.
Keep the [unread-only catch-up rule](../specs/assistant-automation/spec.md) for mail
already read elsewhere before processing. Recheck eligibility before delayed changes so a queued
cleanup cannot undo a user's intervening action. This needs explicit tests for in-flight runs.

*Later:* phase 4 does not recheck queued runs on new mail against the user's later actions; that
rule-behaviour change gets its own proposal.

### Make the decision survive a restart

1. Record each new arrival with account, mailbox, UIDVALIDITY and UID in the same commit that
   makes it visible to queries. Exclude initial history, backfill, search results and UID resets.
   Preserve existing Message-ID handling for mail that returns to the Inbox. Keep the arrival
   record independent of the source message row, which can disappear on a move.
2. Commit the selected work and the automation cursor together. Today the cursor advances before
   the call to enqueue the run. Give each job a stable ID that the existing queue can deduplicate
   if the server restarts during handoff. Correlate each batch with a run ID and its member
   arrivals. A shared thread going idle is insufficient. Record success, failure, cancellation
   and skipped work. Reuse [interrupted-run recovery](../../apps/server/src/agents/AgentThreads.ts)
   and reconcile provider state before retrying uncertain side effects.
3. Keep processing state separate from release time. A deadline worker must run even when agent
   work is blocked. On completion or expiry, recheck current mail state and the
   [notification policy](../../apps/server/src/notifications/newMailPolicy.ts). Commit release and
   any pending push together, with a unique entry per device and arrival. Recover unfinished work
   at startup. Never replay a user-stopped run. Keep existing rule access limits, including no
   automatic sending or permanent deletion. Flag uncertain external actions such as one-click
   unsubscribe for review instead of blindly repeating them.
4. Retry transient push failures with expiry. Check revocation and whether the alert still matters
   before dispatch. Group backlog alerts. Use a stable notification tag to replace duplicates.
   Push delivery is best effort. On launch or reconnect, fetch a fresh Inbox snapshot and counts.
   Live socket events are hints. A durable device change log can wait until offline editing.

## Phone access and push

- Serve only a small mobile web client and its allowlisted API through a separate loopback
  listener behind the private HTTPS route. Keep the existing [administrative RPC endpoint](../../apps/server/src/http/HttpApp.ts),
  OAuth callback and agent MCP endpoint local. Forwarding the entire current port would expose
  the desktop API. Require the exact external host and origin and enforce access on each request
  and socket operation, following [OWASP WebSocket guidance](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html).
- Pair inside the installed app. Use a short-lived, single-use challenge, rate limits and approval
  on the trusted host. Issue a revocable per-device session using a secure, HttpOnly, same-site
  cookie on the dedicated origin. Store only its digest on the host. Protect writes against CSRF.
  Never put the desktop app key in a QR code. Revocation closes sockets, cancels pending pushes
  and removes the subscription. It cannot erase information already shown on a lost phone.
- Start with read-only access to the released Inbox, message details, triage reason, draft preview
  and host status. Fetch details without marking seen. Give later actions separate permissions.
  Keep account setup, agent control, rule editing and sending off the initial phone API.
- Use a manifest, service worker and an explicit **Enable alerts** tap. [WebKit supports Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
  for iPhone and iPad Home Screen web apps from 16.4. The host can submit
  [encrypted Web Push](https://datatracker.ietf.org/doc/html/rfc8291) directly to the subscription's
  push service. Default to generic text and an opaque event ID. Resolve it after authentication.
  A push can arrive when the private route is down, so tapping it needs an offline state.
- A native app can reuse the same decisions and device model. Add a small APNs sender that holds
  the publisher's [APNs signing key](https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns)
  centrally. Keep mail content off that service. Apple [doesn't guarantee background push delivery](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app),
  so processing must finish on the host independently of a phone waking up.

*Later:* phase 5 leaves these out of the mobile web client; each needs its own proposal.

- A read-only device access level, with `messages.get` that does not mark mail seen and a `read`
  RPC class.
- Swipe gestures on message rows.
- Pull to refresh in message lists.
- A two-pane medium layout for iPads in portrait and Split View.
- Loading compact lists 50 rows at a time.
- A failing size budget for the first load; phase 5 only reports compressed sizes.

## Failure modes worth showing in the UI

**Host unreachable** — Show the last successful contact and retry. The pilot has no offline mailbox.
No fresh sync, decisions or pushes while the host is down. On return, use Kinglet's existing
seven-day unread catch-up and summarize the backlog. A timeout on a powered-off machine cannot
rescue delivery. Keep the provider's app available for urgent access.

**Host online, automation paused** — Show the reason, last successful sync per account and pending
count. Mail remains accessible after the deadline. If provider authentication failed, say that
explicitly. A reachable host does not imply fresh mail.

**Must work in Apple Mail** — Investigate a provider-side filter that stages incoming mail in a
separate folder and releases it after processing. This needs provider-specific semantics, a watcher
for the staging folder and an independent way to release stuck mail if the host fails. It still
cannot convey all Kinglet state. Exclude it from the pilot.

## Smallest useful experiments

1. **Prove ordering locally.** With fake agents, make a newsletter rule wait behind another run.
   Assert no flash, badge or alert before it archives. Deliver a second message concurrently and
   verify it can appear independently. Simulate a crash after rule selection, a provider move,
   a timeout, a late result and a user stop. Check that the existing desktop mode stays unchanged.
2. **Prove the host can run alone.** Quit the desktop, deliver mail and reconnect to the same results.
   Exercise restart, a second launch against the same profile and agent authentication under the
   service account. Show last sync and last completed automation separately.
3. **Prove the iPhone path before building a mobile client.** Use a minimal installed page with
   synthetic mail, one-time pairing and a test push. Lock the phone, switch from Wi-Fi to cellular,
   tap the alert, break the private route and revoke the phone while the iPad stays paired. Verify
   the local admin API is unreachable through that route. Then attach the real read-only Inbox.

The pilot succeeds if a closed phone app can open one processed reply, the newsletter never
interrupts the user, and the same result is waiting on the Mac. Measure time from sync to release,
how often the deadline wins and how often a late rule moves already announced mail. Those results
should determine the default wait and whether a stricter mode is worthwhile.
