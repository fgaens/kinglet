## Why

Mail that matters later clutters the inbox now. Snooze hides a message until a chosen time and
brings it back as unread, so the inbox only holds what needs attention today.

## What Changes

- Snooze a message until "Later today", "Tomorrow", "This weekend" or "Next week" from the
  reader toolbar or with the `b` shortcut; unsnooze from the same menu.
- Snoozed messages disappear from inbox and folder lists and show under a new "Snoozed" view
  with the time they come back.
- When the time comes the server removes the snooze and marks the message unread on the
  server, so it resurfaces at the top of the inbox.

## Capabilities

### New Capabilities

- `mail-snooze`: local snoozing of messages.

### Modified Capabilities

None.

## Impact

- Migration `0005_snooze` with table `message_snoozes`.
- `MessageListScope` gains `snoozed`; RPCs `snooze.list`, `messages.snooze`,
  `messages.unsnooze`; service `MailSnooze` with a background wake-up loop.
- Web: snooze menu in the reader, sidebar entry, snooze time in the list.
