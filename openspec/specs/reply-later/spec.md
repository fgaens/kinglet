# reply-later Specification

## Purpose
Defines Reply Later: a local pile of conversations the user still has to answer, kept per
conversation across accounts as a layer over IMAP, the Focus & Reply mode that walks the pile, and
the AI reply drafts the user edits and sends explicitly.

## Requirements

### Requirement: Reply Later pile
The system SHALL keep a local pile of conversations to reply to, across all accounts. An entry
SHALL belong to one account and one conversation (the Message-ID, In-Reply-To and References of the
added message, extended with every local message that refers to them) and SHALL store the time it
was added. Adding a message whose conversation is already in the pile SHALL keep the existing
entry. The pile SHALL never change, move or delete mail on the server. A message without
Message-ID, In-Reply-To and References SHALL NOT be added.

#### Scenario: Add a conversation
- **WHEN** the user adds "Lunch on Friday?" to Reply later
- **THEN** `replyLater.list` returns one entry with that subject, its sender and the time it was
  added, and a `ReplyLaterChanged` event is published

#### Scenario: Same conversation twice
- **WHEN** the user adds a message and then its reply in the same conversation
- **THEN** the pile still holds one entry

#### Scenario: Two accounts
- **WHEN** the user adds one message from each of two accounts
- **THEN** both entries are listed, each with its account

### Requirement: Reply target
An entry's reply target SHALL be the newest local message of its conversation outside Sent, Drafts,
Trash and Junk. Entries without a target SHALL be kept but not listed or counted until a message of
the conversation is local again.

#### Scenario: New message in the conversation
- **WHEN** a conversation is in the pile and a newer reply from the other person arrives
- **THEN** the entry's target becomes the newer message and the pile still holds one entry

### Requirement: Remove from the pile
The user SHALL be able to remove an entry. The system SHALL remove an entry automatically when the
user replies in its conversation: at once for a reply or reply-all sent from Kinglet, and after
sync when a message in that account's Sent folder dated after the entry was added has In-Reply-To
or References pointing into the conversation. Adding an entry SHALL turn on syncing of that
account's Sent folder. Forwarding SHALL NOT remove an entry.

#### Scenario: Remove manually
- **WHEN** the user removes an entry
- **THEN** it is no longer listed and the conversation's mail is unchanged

#### Scenario: Reply from Kinglet
- **WHEN** the user replies to the target of an entry from Kinglet
- **THEN** after the send the entry is gone

#### Scenario: Reply sent from another app
- **WHEN** a message replying to the conversation appears in the account's Sent folder with a date
  after the entry was added
- **THEN** after the next sync the entry is gone

#### Scenario: Older reply
- **WHEN** the Sent folder holds a reply to the conversation dated before the entry was added
- **THEN** the entry stays

### Requirement: Snoozed entries
An entry whose target is snoozed SHALL stay in the pile but SHALL NOT be listed in the Reply later
view, counted or offered by Focus & Reply until the snooze wakes or a newer message of the
conversation arrives. `replyLater.list` SHALL report its snooze time.

#### Scenario: Snooze and wake
- **WHEN** the target of an entry is snoozed until tomorrow
- **THEN** the Reply later count drops by one, and after the snooze wakes the entry is listed again

### Requirement: Reply later view and counts
The web app SHALL show a "Reply later" sidebar entry with the number of listed entries, and a view
listing their targets oldest added first, with each entry's draft state and buttons to start Focus
& Reply and to draft all. The Inbox SHALL show a compact strip with the number waiting and a button
that starts Focus & Reply while the pile has listed entries.

#### Scenario: Strip in the Inbox
- **WHEN** three conversations are in the pile and the user opens the Inbox
- **THEN** a strip says "3 waiting in Reply later" with a "Focus & Reply" button

### Requirement: Add from anywhere
The reader toolbar SHALL offer a Reply later toggle, the `l` shortcut SHALL toggle the open message's
conversation, and message rows SHALL offer the same toggle. Rows of messages labelled `reply` that
are not in the pile SHALL show the add button without hovering.

#### Scenario: Shortcut
- **WHEN** the user presses `l` on a message that is not in the pile
- **THEN** its conversation is added and "Added to Reply later" is shown

### Requirement: Focus & Reply
Focus & Reply SHALL walk through a snapshot of the listed entries, oldest added first, showing one
conversation at a time next to the reply composer used for replies elsewhere (Markdown, preview,
dictation, quoting, follow-up reminder), with a Reply / Reply all choice and the progress as "N of
M". It SHALL offer Send (send, then the next conversation), Skip (next, entry stays), Done (remove
the entry without replying, then next), Snooze (snooze the target, then next) and Exit. Entries that
left the pile meanwhile SHALL be skipped. When a newer message arrives in the shown conversation,
a reply the user already edited SHALL be kept and sent as a reply to the newer message; an
untouched reply SHALL be prepared again for the newer message. After the last conversation it SHALL
show how many were sent, done, snoozed and skipped.

#### Scenario: Walk the pile
- **WHEN** the pile holds three conversations and the user sends a reply to the first and skips the
  second
- **THEN** the progress shows "3 of 3" with the third conversation, and the first entry has left
  the pile while the second is still in it

#### Scenario: Done without replying
- **WHEN** the user chooses Done on a conversation
- **THEN** the entry is removed, nothing is sent and the next conversation is shown

#### Scenario: Newer message while typing
- **WHEN** the user has typed "Friday is fine." and Bob's "Or Saturday?" arrives in the conversation
- **THEN** the typed text stays in the composer and Send replies to "Or Saturday?"

### Requirement: AI reply drafts
The user SHALL be able to request an AI draft for one entry or for all listed entries without a
pending or ready draft. Drafts SHALL be produced one at a time in the background with the chosen
agent through a tool-less turn that declines every approval, from the target's text and up to five
earlier messages of the conversation. Each entry SHALL report its draft as `pending`, `ready` with
the Markdown text, or `failed` with the error, and the UI SHALL show the overall progress. A ready
draft SHALL only prefill the composer; it SHALL never be sent without the user pressing Send.
Drafting SHALL NOT mark any message as read. Drafts that have not started SHALL be dropped when the
entry leaves the pile or the user exits Focus & Reply, and pending drafts SHALL be cleared when the
server starts.

#### Scenario: Draft ready
- **WHEN** the user requests a draft and the agent answers "Thanks, Friday works."
- **THEN** the entry's draft becomes `ready` with that text and nothing is sent

#### Scenario: Draft fails
- **WHEN** the agent turn ends with an error
- **THEN** the entry's draft is `failed` with that error and the user can try again

#### Scenario: Draft all
- **WHEN** the pile holds three entries, one with a ready draft, and the user chooses Draft all
- **THEN** two drafts become `pending` and are drafted one after the other

#### Scenario: Drafting leaves mail unread
- **WHEN** the user drafts a reply to an unread conversation
- **THEN** the conversation is still unread locally and on the server

#### Scenario: Exit cancels queued drafts
- **WHEN** Draft all queued three drafts, the first is being written and the user exits Focus & Reply
- **THEN** the first draft finishes and the other two are dropped without running

#### Scenario: Use a draft
- **WHEN** Focus & Reply shows a conversation with a ready draft
- **THEN** the composer body starts with the draft followed by the quoted original, and the user
  can edit it before sending

### Requirement: Drafts in the user's writing style
AI reply drafts SHALL be requested with the saved writing style in the system prompt, read when the
draft is generated.

#### Scenario: Style saved before drafting
- **WHEN** the user saves the style "- Short, no greeting" and then requests a draft
- **THEN** the drafting turn's system prompt holds that style
