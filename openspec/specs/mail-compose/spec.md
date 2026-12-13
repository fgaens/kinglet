# mail-compose Specification

## Purpose
Lets the user (and later agents acting for the user) write, reply to and forward mail from any
connected account.

## Requirements

### Requirement: Send a message
The system SHALL send a message from a chosen account to one or more To, Cc and Bcc recipients with
a subject and a Markdown body, using that account's SMTP server and credentials. The message SHALL
be `multipart/alternative` with the Markdown source as written as `text/plain` and the rendered
Markdown as `text/html`. Bodies written by agents through the mail tools SHALL be treated the same
way. The From header SHALL use the account's display name and address. Sending SHALL fail without
side effects when no recipient is given or an address is invalid. Only the Send action SHALL send;
pressing Enter in a single-line field such as To or Subject SHALL NOT send.

#### Scenario: Successful send
- **WHEN** the user sends "Lunch?" to `bob@example.com` from `jane@example.com`
- **THEN** the SMTP server accepts the message with From `Jane <jane@example.com>`

#### Scenario: Markdown body
- **WHEN** the user sends the body "Agenda:\n\n- **budget**\n- [notes](https://example.com)"
- **THEN** the `text/plain` part is that text unchanged and the `text/html` part has a list with
  `<strong>budget</strong>` and a link to `https://example.com`

#### Scenario: Enter in the subject
- **WHEN** the user types the subject "Lunch?" and presses Enter
- **THEN** nothing is sent and the compose window stays open

#### Scenario: Invalid address
- **WHEN** the user sends to `bob@`
- **THEN** nothing is sent and the compose window shows which address is invalid

#### Scenario: SMTP rejects login
- **WHEN** the SMTP server rejects the credentials
- **THEN** the compose window stays open with the draft and shows the error

### Requirement: Sent copy
After a successful send the system SHALL append the message to the account's Sent folder, except
for providers that store sent mail themselves (Gmail, Outlook). The copy SHALL contain both the
`text/plain` and the `text/html` part.

#### Scenario: iCloud send
- **WHEN** a message is sent from an iCloud account
- **THEN** the same message (same Message-ID) appears in its Sent folder

#### Scenario: Both parts in the copy
- **WHEN** a Markdown message is sent from a custom IMAP account
- **THEN** its Sent copy has a `text/plain` part with the source and a `text/html` part with the
  rendered body

### Requirement: Reply, reply all and forward
The system SHALL prefill replies with the original sender (reply) or sender plus all other
recipients except the account itself (reply all), a `Re:` subject, and the quoted original body
as a Markdown blockquote (every line prefixed with `> `); forwards SHALL get a `Fwd:` subject and
the original headers and body inline. Replies SHALL set `In-Reply-To` and `References`, and SHALL
mark the original as answered after sending.

#### Scenario: Reply all
- **WHEN** Jane replies all to a message from Bob to Jane and Carol, cc Dan
- **THEN** To is Bob, Cc is Carol and Dan, and Jane is not a recipient

#### Scenario: Threading headers
- **WHEN** Jane replies to a message with Message-ID `<a@x>` and References `<r@x>`
- **THEN** the reply has `In-Reply-To: <a@x>` and `References: <r@x> <a@x>`

#### Scenario: Quoted original renders as a quote
- **WHEN** Jane replies to "See you at noon" and sends
- **THEN** the `text/plain` part has `> See you at noon` and the `text/html` part has it inside a
  `<blockquote>`

### Requirement: Dictate the message
The compose dialog SHALL offer a microphone button when the browser supports speech
recognition. While it listens, recognised text SHALL be inserted at the cursor of the message
body, with a separating space and a capital letter at the start of a sentence; pressing the
button again, sending or closing SHALL stop listening.

#### Scenario: Dictate into a reply
- **WHEN** the user replies, presses the microphone and says "sounds good see you Thursday"
- **THEN** "Sounds good see you Thursday" appears above the quoted message

#### Scenario: Continue a sentence
- **WHEN** the body is "Hi Jane," and the user dictates "thanks for the update"
- **THEN** the body becomes "Hi Jane, thanks for the update"

#### Scenario: Microphone blocked
- **WHEN** the browser denies microphone access
- **THEN** the notice "Microphone access is blocked" is shown and listening stops

#### Scenario: Unsupported browser
- **WHEN** the browser has no speech recognition
- **THEN** no microphone button is shown

### Requirement: Safe Markdown rendering
The system SHALL render Markdown with raw HTML disabled, so tags in the body appear as text. Links
SHALL only be created for `http`, `https` and `mailto` targets; other targets SHALL stay as text.
Images SHALL NOT be rendered. The HTML SHALL use simple semantic tags with short inline styles
for blockquotes, code and tables, and SHALL contain no scripts, external stylesheets or remote
assets.

#### Scenario: Raw HTML is escaped
- **WHEN** the body contains `<script>alert(1)</script>`
- **THEN** the HTML part shows `&lt;script&gt;` as text and has no `<script>` element

#### Scenario: Unsafe link
- **WHEN** the body contains `[click](javascript:alert(1))`
- **THEN** the HTML part has no link to `javascript:`

### Requirement: Write and preview
The compose dialog SHALL offer a Write / Preview toggle. Preview SHALL show the body rendered by
the same renderer used for sending, through the sanitized email view; Write SHALL return to the
editable source with the draft unchanged.

#### Scenario: Preview a list
- **WHEN** the user writes "- one\n- two" and switches to Preview
- **THEN** a bulleted list with "one" and "two" is shown

#### Scenario: Back to writing
- **WHEN** the user switches from Preview back to Write
- **THEN** the textarea shows the same Markdown source
