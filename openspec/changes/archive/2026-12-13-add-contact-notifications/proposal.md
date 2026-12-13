## Why

Kinglet notifies about every unread message from an Imbox sender. That is too much for a busy
inbox and too little for the few people and conversations the user never wants to miss. HEY lets
the user pick per contact whether they want to be notified and turn on "heads up" for single
conversations. Kinglet can go one step further with the assistant: notify only for Imbox mail that
triage says needs attention. Assistant notifications are always on today, with no way to turn off
the noisy ones.

## What Changes

- A notification preference per normalized sender address on the sender row: `default`, `always`
  or `never`. `never` silences the sender; `always` notifies for all their new mail, also from The
  Feed or Paper Trail, but never while the Screener holds them back. Set from the reader ("Notify
  me about mail from …"), from the Destinations sender list and from Settings → Notifications.
- "Notify me about replies" per conversation (HEY's heads up): new messages in a watched
  conversation notify regardless of the sender's preference and the global policy. Mute wins.
- A global new-mail policy in the server settings, default `imbox` (today's behaviour): `imbox`
  (all Imbox mail), `selected` (only `always` senders and watched conversations) or `smart`
  (Imbox mail that triage labels `reply` or `action`, plus `always` senders and watched
  conversations).
- Smart mode triages new Imbox mail without a stored label in one `OneShotTurns` turn of the first
  available agent, stores the labels like a normal triage run, and delays those notifications until
  the labels arrive. Stored labels are reused. After 60 seconds, when no agent is available or when
  triage fails, it falls back to the `imbox` rule. The notification body adds the triage reason.
- Server settings for the assistant notification types: finished, approval needed, question,
  failed (all on by default).
- Settings → **Notifications**: the desktop notification switch for this device (same stored value
  as the sidebar bell, which stays as a quick toggle), the new-mail policy with a note that smart
  mode spends agent tokens, the assistant notification switches, and the senders with a non-default
  preference and the watched conversations, each removable.
- MCP tool `set_sender_notifications` (approval required); `list_senders` reports each sender's
  preference.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `notifications`: policy, sender preferences, watched conversations, smart mode, assistant
  notification types, device switch in Settings.
- `server-settings`: notification settings and their defaults.
- `settings`: a Notifications section.
- `sender-destinations`: the notification preference in the Destinations sender list.
- `mail-mcp`: the sender notification tool.

## Non-goals

- Notification sounds, badges, quiet hours or per-account policies.
- Push notifications to other devices or a mobile app; notifications stay desktop notifications of
  the open client.
- Changing how triage runs from the Triage button, or triaging Feed and Paper Trail mail.
- Choosing the smart-mode agent; it uses the first available one, like the Triage button.
- An MCP tool for watching conversations.
- Thread and contact notes (next feature).

## Impact

- `packages/contracts`: `SenderNotify`, `SenderInfo.notify`, `SenderListInput.customNotify`,
  `SetNotifyInput`, `WatchedConversation`, notification settings and patch, `NewMailItem.reason`,
  RPCs `senders.setNotify`, `conversations.watch|unwatch|watched`, `MailEvent`
  `WatchedChanged`.
- `apps/server`: migration `0014_contact_notifications` (`senders.notify`, `notify_at`,
  `watched_conversations`, `watched_message_ids`), `SenderStore` notify queries, `MailStore`
  watched conversations, `MailWatch` service, pure `newMailVerdict` policy, `Notifier` with policy,
  smart mode and assistant type filter, `MailTriage.labelsFor`, MCP tool.
- `apps/web`: Notifications settings section, notify menu in the reader toolbar, notify picker in
  the Destinations list, shared device notification hook.
