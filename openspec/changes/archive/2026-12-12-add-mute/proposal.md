## Why

Long reply-all threads keep pulling the user back into the inbox. Muting a conversation keeps
later replies out of the inbox without unsubscribing or writing filters.

## What Changes

- "Mute conversation" in the reader toolbar (shortcut `m`) mutes the open message's
  conversation: the message is marked read and archived, and later messages of that
  conversation that land in the inbox are marked read and archived too.
- Opening a message of a muted conversation shows "Unmute conversation" instead; unmuting stops
  the automatic archiving but does not move anything back.

## Capabilities

### New Capabilities

- `mail-mute`: muting conversations.

### Modified Capabilities

None.

## Impact

- Migration `0007_mute` with tables `muted_conversations` and `muted_message_ids`.
- RPCs `conversations.mute`, `conversations.unmute`, `conversations.muted`; service `MailMute`
  reacting to `MessagesChanged`.
- Web: toolbar toggle and `m` shortcut.
