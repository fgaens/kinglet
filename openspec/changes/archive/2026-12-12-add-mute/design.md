## Context

nai has no thread model yet. Messages carry their Message-ID and In-Reply-To; fetched bodies
carry References.

## Decisions

- **A conversation is a set of Message-IDs.** Muting stores the message's own Message-ID, its
  In-Reply-To and its References. If one of them already belongs to a muted conversation of
  the account, that conversation is reused.
- **Matching.** An inbox message belongs to a muted conversation when its Message-ID or
  In-Reply-To is in the set, or its fetched References contain one of them. Its own Message-ID
  and In-Reply-To join the set so the chain keeps growing.
- **Action.** Matching messages are marked read, then moved to the Archive role (or only marked
  read if the account has no archive folder), through `MailActions`.
- **Trigger.** `MailMute.apply` runs right after muting and on every `MessagesChanged` event,
  serialised by a semaphore. The moves it causes publish `MessagesChanged` again, which finds
  nothing left and stops.
- **Local only.** Like snooze, mutes live in nai's database.
