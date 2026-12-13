## MODIFIED Requirements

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
