## Context

`Notifier` watches `MessagesChanged`, takes unread inbox arrivals above a per-inbox watermark and
drops muted mail, mail the Screener hides and mail from senders outside the Imbox. Senders live in
the `senders` table keyed on the normalized address (`SenderStore`), with nullable decision and
destination since `0012`. Muted conversations are a set of Message-IDs per account
(`muted_conversations`, `muted_message_ids`). Triage labels are stored per message in
`message_triage` and produced by `MailTriage` through `OneShotTurns`. Server settings are a JSON
file with defaults (`ServerSettingsStore`); the desktop notification switch is a per-browser
`localStorage` value `kinglet.notifications`.

## Goals / Non-Goals

**Goals:** let the user choose who and what notifies them, per sender, per conversation and
globally, with an assistant-backed smart mode that never loses a notification when the agent is
slow or missing.

**Non-Goals:** sounds, quiet hours, per-account policies, push to other devices.

## Decisions

### Sender preference on the sender row

Migration `0014_contact_notifications` adds `senders.notify` (NULL = `default`) and `notify_at`.
`senders.setNotify {addresses, notify}` upserts rows like `setDestination`, leaving decision and
destination untouched; `default` writes NULL. `SenderInfo` gets `notify`, and `senders.list` gets a
`customNotify` filter that returns only senders with `always` or `never` (the Settings list and the
reader menu read this short list instead of one query per message).

### Watched conversations mirror muted ones

`watched_conversations (id, account_id, subject, watched_at)` and `watched_message_ids
(conversation_id, message_id_header)`, both cascading on account removal. Watching stores the
message's Message-ID, In-Reply-To and References; a new inbox message matches when its Message-ID
or In-Reply-To or stored References hit the set, and its own Message-ID is then added so the chain
continues. `MailWatch` exposes `watch`, `unwatch`, `list` and `matchAmong(messages)` (matches and
extends). RPCs `conversations.watch|unwatch|watched`; changes publish `WatchedChanged`.

### Policy as a pure function

```
newMailVerdict(policy, { destination, preference, screenedOut, muted, watched })
  muted                 → skip
  screenedOut           → skip
  watched               → notify
  preference = never    → skip
  preference = always   → notify
  destination ≠ imbox   → skip
  policy imbox          → notify
  policy selected       → skip
  policy smart          → triage
smartVerdict(label)     → reply|action: notify with reason; other label: skip; none: notify
```

`Notifier.checkInbox` gathers the facts for the unread arrivals in a few set queries (muted,
screener-hidden, destination, preference, watched) and publishes the `notify` messages at once.

### Smart mode

The `triage` messages are handed to a fiber forked in the Notifier's scope, so the inbox lock is
not held while the agent thinks. It calls `MailTriage.labelsFor(ids)`: stored labels are returned
as they are; the rest are triaged in one turn of the first available provider (the order of
`AgentProviders.all`: Claude, then Codex) under the same semaphore as triage runs, saved, and
`TriageChanged` is published. The call is wrapped in `Effect.timeoutOption(smartTimeout)` (60 s,
injectable for tests) and every failure becomes "no labels", so the fallback is the `imbox` rule.
`NewMailItem.reason` carries the label's reason for smart notifications; the client body becomes
`subject` and, on a second line, the reason.

### Settings

```
notifications: {
  newMail: "imbox" | "selected" | "smart",              default "imbox"
  assistant: { finished, approval, question, failed },  default all true
}
```

`applySettingsPatch` merges `notifications.assistant` one level deeper. `Notifier` reads the
settings per check, so changes apply to the next notification. The file keeps storing only
non-default values.

### Device switch

The desktop switch stays per device and keeps its `localStorage` key and values, so an existing
"on" carries over with no migration. A shared `useDeviceNotifications` hook (permission request,
blocked notice) backs both the sidebar bell and the Settings switch; both read the same atom.

### Web

- Reader toolbar: a bell-ring menu "Notifications" with "Notify me about mail from <sender>":
  Default / Always / Never, and a "Notify me about replies" checkbox for the conversation. The
  existing mute button keeps its place.
- Destinations sender rows get a compact notify select next to the destination.
- Settings → Notifications (between Destinations and About): This device, New mail (radio group
  with token note for smart), Assistant (four switches), Senders (non-default, each with Remove
  that sets `default`) and Conversations (watched, each with Remove).

### MCP

`set_sender_notifications {address, notify}` asks for approval with a detail naming the sender and
the old and new preference. `list_senders` adds `notify` to each entry.

## Risks / Trade-offs

- [Smart mode delays notifications up to the timeout] → only for Imbox mail under smart mode; the
  fallback always notifies.
- [Smart mode spends agent tokens on every sync with new Imbox mail] → said in Settings; one turn
  per batch, stored labels are reused, Feed and Paper Trail mail is never triaged.
- [A watched conversation matched only through References needs a fetched body] → Message-ID and
  In-Reply-To come with the headers; References are checked when the body is stored, as for mute.
- [Table change on existing databases] → covered by a migration test from `0013`.
