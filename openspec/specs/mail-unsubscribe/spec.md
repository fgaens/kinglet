# mail-unsubscribe Specification

## Purpose
Defines how Kinglet unsubscribes from mailing lists: which target it reads from a message's
`List-Unsubscribe` headers, how the server performs it safely, and where the reader and the
Screener offer it.

## Requirements

### Requirement: Unsubscribe target
When the server fetches a message it SHALL read the `List-Unsubscribe` and
`List-Unsubscribe-Post` headers and keep one target: `oneClick` when an `https:` URL is listed and
the Post header is `List-Unsubscribe=One-Click`, else `mail` when a `mailto:` address is listed,
else `link` when an `https:` URL is listed. `http:` URLs SHALL be ignored. `messages.get` SHALL
return the method, what it points at (the host, the address or the URL) and when the user last
asked to unsubscribe from that sender, or nothing when the message has no target.

#### Scenario: One-click
- **WHEN** a message has `List-Unsubscribe: <https://news.example.com/u/42>` and
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click`
- **THEN** its detail has an unsubscribe target with method `oneClick` pointing at
  `news.example.com`

#### Scenario: Mail before link
- **WHEN** a message lists `<https://news.example.com/u/42>, <mailto:leave@news.example.com>`
  without the Post header
- **THEN** its target has method `mail` pointing at `leave@news.example.com`

#### Scenario: No header
- **WHEN** a message has no `List-Unsubscribe` header, or only an `http:` URL
- **THEN** its detail has no unsubscribe target

### Requirement: Unsubscribing
`messages.unsubscribe` SHALL perform the target of a message. For `oneClick` the server SHALL send
an HTTPS `POST` with the form body `List-Unsubscribe=One-Click` to the URL, without cookies and
without following redirects, and SHALL treat a 2xx answer as done. The server SHALL refuse URLs
whose host is or resolves to a loopback, private or link-local address. For `mail` the server
SHALL send an email from the account that received the message to the listed address, with the
subject and body the `mailto:` gives, or "unsubscribe" when it gives none. For `link` the call
SHALL fail and say to open the page. On success the server SHALL record the time for that sender;
on failure nothing SHALL be recorded and the error SHALL say what went wrong.

#### Scenario: One-click request
- **WHEN** the user unsubscribes from a message with a `oneClick` target
- **THEN** the server posts `List-Unsubscribe=One-Click` to the URL and the message's detail shows
  when the user asked

#### Scenario: Unsubscribe email
- **WHEN** the user unsubscribes from a message with target
  `mailto:leave@news.example.com?subject=stop`
- **THEN** an email with subject "stop" goes from the receiving account to
  `leave@news.example.com`

#### Scenario: Server says no
- **WHEN** the one-click URL answers 500
- **THEN** the call fails, says the sender's server answered 500, and no request is recorded

#### Scenario: Local address
- **WHEN** the one-click URL is `https://127.0.0.1/u` or its host resolves to `10.0.0.5`
- **THEN** no request is sent and the call fails

#### Scenario: No target
- **WHEN** the user unsubscribes from a message without a target
- **THEN** the call fails and says the message has no unsubscribe information

### Requirement: Unsubscribe in the reader
The reader SHALL show an Unsubscribe action on messages with a target. For `oneClick` it SHALL run
at once. For `mail` it SHALL first ask for confirmation, naming the account the email is sent from
and the address it goes to. For `link` it SHALL open the page in the browser. While a request
runs the action SHALL be disabled; a failure SHALL be shown next to it. When the user asked before,
the reader SHALL show when, and SHALL keep the action available.

#### Scenario: One press
- **WHEN** the user presses Unsubscribe on a newsletter with a `oneClick` target
- **THEN** the request is sent and the reader shows "Unsubscribe requested" with the time

#### Scenario: Confirm the email
- **WHEN** the user presses Unsubscribe on a message with a `mail` target
- **THEN** a dialog says an email will be sent from `jane@example.com` to
  `leave@news.example.com`, and nothing is sent until the user confirms

#### Scenario: No target, no action
- **WHEN** the user reads a message from a person
- **THEN** the reader shows no Unsubscribe action

### Requirement: Unsubscribe in the Screener
The Screener list SHALL tell for each sender which of their messages, the newest first, has a
`oneClick` or `mail` target. For such senders the Screener SHALL offer "Deny & unsubscribe" next
to Deny: it SHALL unsubscribe with that message and then deny the sender. When unsubscribing
fails the sender SHALL still be denied and the Screener SHALL show the error.

#### Scenario: Deny and unsubscribe
- **WHEN** the user presses "Deny & unsubscribe" on a pending newsletter sender
- **THEN** the one-click request is sent and the sender is denied

#### Scenario: Unsubscribing fails
- **WHEN** the user presses "Deny & unsubscribe" and the sender's server answers 500
- **THEN** the sender is denied and the Screener says it could not unsubscribe

#### Scenario: No target
- **WHEN** a pending sender's messages have no `oneClick` or `mail` target
- **THEN** the card only offers Allow and Deny
