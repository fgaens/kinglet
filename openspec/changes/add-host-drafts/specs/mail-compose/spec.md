## MODIFIED Requirements

### Requirement: Reply, reply all and forward
The system SHALL prefill replies with the original sender (reply) or sender plus all other
recipients except the account itself (reply all), a `Re:` subject, and the quoted original body
as a Markdown blockquote (every line prefixed with `> `); forwards SHALL get a `Fwd:` subject and
the original headers and body inline. Replies SHALL set `In-Reply-To` and `References`, and SHALL
mark the original as answered after sending. A reply SHALL carry the original's Message-ID and
References. When the original is no longer where the reply was started, because it was moved or
deleted, the system SHALL use the message with that Message-ID in the same account, and when there
is none, SHALL still send the reply with those threading headers without marking anything
answered.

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

#### Scenario: Original archived while replying
- **WHEN** Jane starts a reply to Bob's `<a@example.com>` on the Mac, archives that message on her
  iPhone and then sends the reply
- **THEN** the reply is sent with `In-Reply-To: <a@example.com>` instead of failing with "The
  message you are replying to is gone"

#### Scenario: Original deleted while replying
- **WHEN** the original is deleted permanently before Jane sends her reply
- **THEN** the reply is sent with `In-Reply-To: <a@example.com>` and nothing is marked answered
