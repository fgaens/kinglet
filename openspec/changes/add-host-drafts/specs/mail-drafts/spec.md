## Purpose

Keeps what the user writes on the host while they type, so a draft survives a closed compose, an
app ended in the background, a quit app and a lost connection, and can be finished on another
device.

## ADDED Requirements

### Requirement: Drafts on the host
The host SHALL store drafts in the profile. A draft SHALL have an id made by the client, a version
that increases with every accepted save, the account, the To, Cc and Bcc text as typed, the
subject, the Markdown text, the message it replies to or none, and the follow-up setting. It SHALL
also record when and on which device or host it was last saved. Whenever the message a draft
replies to changes, the host SHALL record that message's Message-ID and References. A save for an
id the host does not know SHALL create the draft. A draft SHALL be created on the first change in
compose, not when compose opens. Drafts SHALL be available to every paired device with the `mail`
permission.

#### Scenario: First change creates the draft
- **WHEN** Jane replies to Bob's "Lunch on Friday?" on her iPhone and types "Friday works"
- **THEN** within 2 seconds the host holds a draft from `jane@example.com` to `bob@example.com`
  with the subject "Re: Lunch on Friday?", the text "Friday works" above the quote, and "Jane's
  iPhone" as the device

#### Scenario: Untouched reply
- **WHEN** Jane opens Reply and closes it without changing anything
- **THEN** no draft is created

#### Scenario: Repeated first save
- **WHEN** the first save of a new draft reaches the host twice because the answer was lost
- **THEN** the host holds one draft

#### Scenario: Half-typed address
- **WHEN** Jane types `carol@` in Cc and the draft is saved
- **THEN** the draft's Cc is `carol@` and opening it shows the same text

#### Scenario: Layout switch while writing
- **WHEN** Jane writes a reply on an iPad in portrait and turns it to landscape
- **THEN** compose keeps the same draft and no second draft is created

#### Scenario: Mail-only device
- **WHEN** an iPhone paired without the assistant permission writes a reply
- **THEN** its draft is saved on the host

### Requirement: Saving while typing
The client SHALL save a changed draft 1 second after the last change, at least every 5 seconds
while the user keeps typing, and at once when compose closes, when Focus & Reply moves to another
conversation, and when the page goes to the background or is hidden. Compose SHALL show whether the
draft is saving, saved on the host, saved only on this device, or not saved and why. A save SHALL
NOT change what the form shows, other than which draft it belongs to after a copy.

#### Scenario: Pause while typing
- **WHEN** Jane types "See you at noon" and stops
- **THEN** after about 1 second the draft is saved and compose shows "Saved"

#### Scenario: App goes to the background (manual check on a real iPhone)
- **WHEN** Jane switches from Kinglet to Safari 300ms after typing a word on her iPhone
- **THEN** the word reaches the host, or is kept on the iPhone until it does

#### Scenario: App ended in the background
- **WHEN** iOS ends Kinglet while a reply to Bob is open and Jane opens Kinglet again within 24
  hours
- **THEN** compose opens with the reply as she left it

#### Scenario: Quit on the Mac
- **WHEN** Jane presses Cmd+Q in the Mac app 300ms after typing in a reply
- **THEN** the reply is on the host with that text when she opens Kinglet again

### Requirement: The host keeps every save
The host SHALL NOT refuse a save because of its version. A save with the content the host already
has SHALL be acknowledged without a change. A save that started from an older version and has
different content, or that belongs to a draft sent or deleted meanwhile, SHALL be stored as a new
draft marked "Copy from <device>", and the device SHALL continue in that copy and say why. An open
compose without unsaved changes SHALL take a newer version saved on another device and show
"Updated on <device> · <time>". Edits SHALL NOT be merged.

#### Scenario: Idle Mac follows the iPhone
- **WHEN** a draft is open on the Mac without unsaved changes and Jane edits it on her iPhone
- **THEN** the Mac shows the iPhone's text with "Updated on Jane's iPhone · 14:32"

#### Scenario: Both changed
- **WHEN** the Mac saved version 5 and the iPhone then saves different text started from version 4
- **THEN** Drafts lists both, the iPhone's as "Copy from Jane's iPhone", and the iPhone shows
  "Changed on Home Mac meanwhile. Your text is kept as a separate draft."

#### Scenario: Deleted on the Mac while open on the iPhone
- **WHEN** Jane deletes a draft on Home Mac and then types in the same draft on her iPhone
- **THEN** the iPhone's text is kept as a new draft with "This draft was deleted on Home Mac. Your
  text is kept as a new draft."

### Requirement: Close keeps the draft
Closing compose, by its close control, Escape, clicking outside the dialog or Cancel on the phone,
SHALL keep a changed draft without asking and show "Draft saved". **Delete draft** SHALL ask "Delete
this draft?" and then remove the draft from the host and the device. An open compose whose draft was
sent or deleted on another device and that has no unsaved changes SHALL close and say where.

#### Scenario: Close a reply
- **WHEN** Jane writes half a reply and presses Escape
- **THEN** compose closes, "Draft saved" is shown and the reply is listed in Drafts

#### Scenario: Delete a draft
- **WHEN** Jane chooses Delete draft and confirms
- **THEN** the draft is gone from Drafts on every device

### Requirement: Drafts list
The web app SHALL show a **Drafts** sidebar entry with the number of open drafts, in the wide
layout and in the compact Mailboxes screen. Its list SHALL show the open drafts of all accounts,
newest first, each with the account, the recipients or "No recipients", the subject or "(no
subject)", the start of the user's own text, whether it is a reply or a forward, whether it is a
copy, and the device and time of the last save. Choosing a draft SHALL open compose with it. The
IMAP Drafts folder of each account SHALL stay a normal folder.

#### Scenario: List on the Mac
- **WHEN** Jane started a reply to Bob on her iPhone at 14:32 and opens Drafts on the Mac
- **THEN** the row shows "Bob Smith", "Re: Lunch on Friday?", "Friday works" and "Jane's iPhone ·
  14:32"

#### Scenario: Finish on the Mac
- **WHEN** Jane opens that row on the Mac, adds "at 12:30" and sends
- **THEN** Bob receives the reply with the text typed on both devices, threaded under his message

#### Scenario: Compact list
- **WHEN** Jane opens Mailboxes on her iPhone and chooses Drafts
- **THEN** the drafts are listed full width and tapping one opens the compose sheet

### Requirement: Continue a reply
Reply, Reply all, and opening a suggested reply from Reply later SHALL open the newest open draft
that replies to the same message, found by the message or its Message-ID in the same account,
instead of starting a new reply, and SHALL show "Continuing your draft from <time>". Forward, a new
message and Follow up SHALL always start a new draft.

#### Scenario: Reply again
- **WHEN** Jane has a draft reply to Bob's message and presses Reply on that message on the Mac
- **THEN** compose opens with the draft, not a fresh reply

### Requirement: Send a draft
Sending a draft SHALL save it and send it in one request, and SHALL send the text the sending device
shows. The send SHALL continue on the host when the device disconnects. The host SHALL fix the
message's Message-ID before handing it to the mail server. It SHALL end the draft when the mail
server accepts the message, and every device SHALL stop listing it. The host SHALL NOT send the same
draft content twice: a repeated send SHALL return the first result, waiting for it while the first
send runs. A failure before the message body reached the mail server SHALL keep the draft open with
the error. When the host cannot tell whether the message went out, after a failure during or after
the message body or after a restart, it SHALL look for the Message-ID in the account's Sent folder,
end the draft when it finds it, and otherwise keep the draft with "Kinglet stopped while sending
this. Check Sent before sending it again."

#### Scenario: Send removes the draft
- **WHEN** Jane sends her reply to Bob
- **THEN** the reply is sent once and Drafts no longer lists it on the Mac or the iPhone

#### Scenario: Answer lost
- **WHEN** the iPhone's connection drops while the host sends a reply, and the iPhone sends again
  after it reconnects
- **THEN** the host finishes the first send, sends no second message, and the iPhone shows
  "Message sent"

#### Scenario: Send on two devices
- **WHEN** Jane presses Send on the Mac and on the iPhone for the same draft with the same text at
  the same moment
- **THEN** Bob receives one message

#### Scenario: Login refused
- **WHEN** the mail server rejects the login while Jane sends a draft
- **THEN** compose stays open with the error and the draft stays in Drafts

#### Scenario: Host restarts while sending
- **WHEN** the host restarts after handing a reply to the mail server and before recording it
- **THEN** the host finds the reply's Message-ID in Sent and the draft is no longer listed

#### Scenario: Cannot tell
- **WHEN** the host restarts during a send and the reply is not in Sent
- **THEN** the draft is listed with "Kinglet stopped while sending this. Check Sent before sending
  it again."

### Requirement: Draft copy on the device
The client SHALL keep every changed draft on the device within about 300 milliseconds of the change
and SHALL remove it once the host acknowledges that content. It SHALL keep no other mail. When the
connection returns, it SHALL save each kept draft like any other save. The device copy SHALL be
removed when the device session ends, so a device revoked while offline loses drafts it could not
save. When the device cannot store the copy, compose SHALL show "Not saved on this device" and keep
the text.

#### Scenario: Write on the train
- **WHEN** Jane writes a reply on her iPhone without a network, closes Kinglet and opens it later
  with a network
- **THEN** the reply is saved on the host and the iPhone no longer keeps a copy

#### Scenario: Sent elsewhere meanwhile
- **WHEN** the iPhone kept an offline change to a draft Jane then sent from the Mac
- **THEN** the iPhone's text becomes a new draft with "This draft was sent from Home Mac. Your
  text is kept as a new draft."

#### Scenario: Revoked while offline
- **WHEN** the iPhone is revoked while it keeps a draft it could not save, and the network returns
- **THEN** the iPhone shows Link this device, the draft copy is gone from the iPhone, and the host
  does not have that text

### Requirement: Draft limits and retention
The host SHALL keep an open draft until it is sent or deleted. It SHALL refuse a new draft when the
profile has 1,000 open drafts, and SHALL refuse any save or draft send whose text is over 256 KB or
whose To, Cc, Bcc or subject is over 10,000 characters, with a message saying why and without
changing the form. Removing an account SHALL delete its drafts. The host SHALL forget a sent or
deleted draft 30 days after it ended.

#### Scenario: Too many drafts
- **WHEN** the profile has 1,000 open drafts and Jane starts another reply
- **THEN** compose shows "Too many drafts. Delete some in Drafts." and keeps the text

#### Scenario: Too long
- **WHEN** Jane pastes 300 KB of text into a draft
- **THEN** compose shows "This draft is too long to save (over 256 KB)" and keeps the text

#### Scenario: Account removed
- **WHEN** Jane removes `jane@example.com` from Kinglet
- **THEN** its drafts are no longer listed

### Requirement: Draft events
The host SHALL publish a drafts change on the mail event stream when a draft is saved, sent or
deleted, with the draft's id and new version, so every open client updates its Drafts list, its
count and an open draft.

#### Scenario: List updates
- **WHEN** Drafts is open on the Mac and Jane starts a new reply on her iPhone
- **THEN** the Mac lists it without a reload
