# mail-reading Specification

## Purpose
Lets the user browse folders and read messages safely in the Kinglet client.

## Requirements

### Requirement: Folder navigation
The client SHALL list accounts with their folders in the sidebar, inbox first, then the other
role folders, then the rest alphabetically, each with its unread count. A unified "Inbox" entry
SHALL list the inbox mail of all accounts from senders whose destination is the Inbox, with the
Inbox unread count.

#### Scenario: Unified inbox
- **WHEN** two accounts are connected and the user opens "Inbox"
- **THEN** Inbox messages of both inboxes are listed together, newest first, each with its account
  marked

### Requirement: Message list
The client SHALL show sender, subject, snippet, date, unread state, flag and attachment indicator
for each message, newest first.

#### Scenario: Unread styling
- **WHEN** a message is unread
- **THEN** its row is visually distinct from read rows

### Requirement: Message reader
The client SHALL show the selected message's headers and body. The body SHALL be fetched on first
open and cached locally. Opening a message SHALL mark it read on the server.

#### Scenario: First open
- **WHEN** the user opens a message whose body is not cached
- **THEN** the body is fetched, shown, stored, and the message is marked `\Seen` on the server

#### Scenario: Plain-text only
- **WHEN** the message has no HTML part
- **THEN** the text part is shown with links made clickable

### Requirement: Safe HTML rendering
The client SHALL render HTML bodies sanitized and inside a sandboxed frame that cannot run scripts
or reach the app. Remote images and other remote resources SHALL be blocked until the user allows
them for that message. Links SHALL open in the system browser.

#### Scenario: Tracking pixel
- **WHEN** a newsletter includes `<img src="https://tracker.example/p.gif">`
- **THEN** no request is made to `tracker.example` until the user clicks "Load remote content"

#### Scenario: Script in mail
- **WHEN** a message contains `<script>`
- **THEN** the script does not run

### Requirement: Read a message aloud
The reader SHALL offer "Read aloud", also with the `v` shortcut, when the browser supports
speech synthesis. It SHALL read the sender, the subject and the body as plain text, with URLs
said as "link". Pressing it again or opening another message SHALL stop reading.

#### Scenario: Read
- **WHEN** the user presses `v` on "Lunch on Thursday?" from Linus
- **THEN** the browser says "From Linus. Subject: Lunch on Thursday?" and then the body

#### Scenario: Stop
- **WHEN** the user presses `v` again while it reads
- **THEN** reading stops

#### Scenario: Unsupported
- **WHEN** the browser has no speech synthesis
- **THEN** no Read aloud button is shown

### Requirement: Linked work items
The reader SHALL show a "Linked work" row when a message references work items: GitHub issues
and pull requests, GitLab issues and merge requests, Jira issues and Linear issues, found in the
subject, the text or HTML links. Each item SHALL appear once, at most eight SHALL show, and each
SHALL open its canonical URL in a new tab. A bare Jira key SHALL link only when the message also
holds a Jira browse link, to that link's site.

#### Scenario: GitHub notification
- **WHEN** a message links `https://github.com/acme/api/pull/42/files` and
  `https://github.com/acme/api/pull/42#issuecomment-1`
- **THEN** one chip "acme/api#42" opens `https://github.com/acme/api/pull/42`

#### Scenario: Jira key in the subject
- **WHEN** the subject is "FOR-212 is ready for review" and the body links
  `https://example.atlassian.net/browse/FOR-210`
- **THEN** chips "FOR-212" and "FOR-210" link to `https://example.atlassian.net/browse/…`

#### Scenario: Lookalike keys
- **WHEN** a message without Jira links mentions "UTF-8"
- **THEN** no chip is shown
