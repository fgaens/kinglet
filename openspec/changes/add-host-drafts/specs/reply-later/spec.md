## MODIFIED Requirements

### Requirement: Focus & Reply
Focus & Reply SHALL walk through a snapshot of the listed entries, oldest added first, showing one
conversation at a time next to the reply composer used for replies elsewhere (Markdown, preview,
dictation, quoting, follow-up reminder), with a Reply / Reply all choice and the progress as "N of
M". It SHALL offer Send (send, then the next conversation), Skip (next, entry stays), Done (remove
the entry without replying, then next), Snooze (snooze the target, then next) and Exit. Entries that
left the pile meanwhile SHALL be skipped. When a newer message arrives in the shown conversation,
a reply the user already edited SHALL be kept and sent as a reply to the newer message; an
untouched reply SHALL be prepared again for the newer message. After the last conversation it SHALL
show how many were sent, done, snoozed and skipped. The reply SHALL be saved as a draft on the host
like compose. Skip, Done, Snooze and Exit SHALL keep a changed reply as a draft and show "Reply kept
in Drafts"; Exit SHALL NOT ask before leaving. When the conversation has an open draft reply, the
composer SHALL start from that draft instead of the AI draft. When a kept reply moves to a newer
message, its draft SHALL reply to that message from then on.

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

#### Scenario: Skip keeps the reply
- **WHEN** the user types "Let me check my calendar" and chooses Skip
- **THEN** "Reply kept in Drafts" is shown and Drafts lists the reply

#### Scenario: Exit while writing
- **WHEN** the user types a reply and chooses Exit
- **THEN** Focus & Reply closes without asking and the reply is listed in Drafts

#### Scenario: Draft from the iPhone
- **WHEN** the user started a reply to Bob on the iPhone and later reaches Bob's conversation in
  Focus & Reply on the Mac, where an AI draft is ready
- **THEN** the composer shows the reply from the iPhone, and Use draft offers to replace it
