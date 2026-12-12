## Context

IMAP has no snooze. Gmail's snooze is not exposed over IMAP either, so nai keeps snoozes in its
own database.

## Decisions

- **Local table** `message_snoozes(message_id PK → messages ON DELETE CASCADE, until,
  created_at)`. The message stays in its folder on the server; nai only hides it. A message
  moved or deleted elsewhere loses its snooze through the cascade.
- **Hidden from lists, not from counts.** Folder and inbox lists exclude snoozed messages;
  `countMessages` keeps counting them so "load older" logic is unaffected.
- **Wake-up.** A scoped fiber runs `releaseDue` every 30 seconds: it deletes due snoozes, marks
  those messages unread through `MailActions.setFlags` and publishes `MessagesChanged`. A
  failed flag update is logged; the message still reappears.
- **Times are chosen in the browser** (`snoozeOptions(now)` in contracts) so "Tomorrow 08:00"
  means the user's local time; the server only stores an ISO instant.

## Risks

- Snoozes do not sync to other mail clients; on another device the message stays visible.
