# mail-compose Specification

## Purpose
Lets the user (and later agents acting for the user) write, reply to and forward mail from any
connected account.

## Requirements

### Requirement: Send a message
The system SHALL send a message from a chosen account to one or more To, Cc and Bcc recipients with
a subject and a plain-text body, using that account's SMTP server and credentials. The From header
SHALL use the account's display name and address. Sending SHALL fail without side effects when no
recipient is given or an address is invalid.

#### Scenario: Successful send
- **WHEN** the user sends "Lunch?" to `bob@example.com` from `jane@example.com`
- **THEN** the SMTP server accepts the message with From `Jane <jane@example.com>`

#### Scenario: Invalid address
- **WHEN** the user sends to `bob@`
- **THEN** nothing is sent and the compose window shows which address is invalid

#### Scenario: SMTP rejects login
- **WHEN** the SMTP server rejects the credentials
- **THEN** the compose window stays open with the draft and shows the error

### Requirement: Sent copy
After a successful send the system SHALL append the message to the account's Sent folder, except
for providers that store sent mail themselves (Gmail, Outlook).

#### Scenario: iCloud send
- **WHEN** a message is sent from an iCloud account
- **THEN** the same message (same Message-ID) appears in its Sent folder

### Requirement: Reply, reply all and forward
The system SHALL prefill replies with the original sender (reply) or sender plus all other
recipients except the account itself (reply all), a `Re:` subject, and the quoted original body;
forwards SHALL get a `Fwd:` subject and the original headers and body inline. Replies SHALL set
`In-Reply-To` and `References`, and SHALL mark the original as answered after sending.

#### Scenario: Reply all
- **WHEN** Jane replies all to a message from Bob to Jane and Carol, cc Dan
- **THEN** To is Bob, Cc is Carol and Dan, and Jane is not a recipient

#### Scenario: Threading headers
- **WHEN** Jane replies to a message with Message-ID `<a@x>` and References `<r@x>`
- **THEN** the reply has `In-Reply-To: <a@x>` and `References: <r@x> <a@x>`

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
