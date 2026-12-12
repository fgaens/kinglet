## Why

Mail the user sent and still needs an answer to is easy to forget. A follow-up reminder tracks
sent messages, notices replies and surfaces the ones that went quiet.

## What Changes

- The compose form gets a "Remind me" choice: off, after 1 day, 3 days or 1 week.
- After sending with a reminder the server tracks the message until a reply arrives (an
  incoming message whose In-Reply-To or References names it) or the user dismisses it. Once the
  reminder time passes without a reply the follow-up is due.
- A "Waiting" view in the sidebar lists tracked messages with their reminder time, marks due
  ones and offers "Follow up" (a prefilled new message) and "Dismiss".

## Capabilities

### New Capabilities

- `mail-follow-ups`: reminders for sent mail without a reply.

### Modified Capabilities

None.

## Impact

- Migration `0006_follow_ups` with table `follow_ups`.
- `Draft` gains optional `followUpDays`; RPCs `followUps.list` and `followUps.dismiss`; mail
  event `FollowUpsChanged`; service `MailFollowUps` with a check loop.
- Web: reminder select in compose, Waiting view and sidebar entry.
