## ADDED Requirements

### Requirement: Unsubscribe tool
The MCP server SHALL offer `unsubscribe`, which unsubscribes from the sender of one message like the
reader's Unsubscribe action and returns the method and the time of the request. It SHALL fetch the
message first when its unsubscribe target is not known yet. When the user already asked to
unsubscribe from that sender, the tool SHALL return that earlier time, say it is an earlier
request, and send nothing.

In an approval-required conversation it SHALL ask an approval that names the sender and the method,
and for a `mail` target also the sending account and the address. With an access token a `oneClick`
target SHALL need the `cleanup` level and a `mail` target SHALL be refused, because it sends mail.
A message without a target SHALL fail the call, and a `link` target SHALL fail with the page's URL.

#### Scenario: One-click with approval
- **WHEN** the agent calls `unsubscribe` for a newsletter with a `oneClick` target in an
  approval-required conversation and the user approves
- **THEN** the request is sent and the tool returns method `oneClick` and the time

#### Scenario: Message outside the inbox
- **WHEN** the agent calls `unsubscribe` for an archived newsletter that was never opened
- **THEN** Kinglet fetches the message, finds its target and the message stays unread

#### Scenario: Asked before
- **WHEN** the user unsubscribed from `news@example.org` on 14 December and the agent calls
  `unsubscribe` for another message of that sender
- **THEN** the tool returns 14 December as an earlier request and no request is sent

#### Scenario: Email needed
- **WHEN** an agent with a `cleanup` token calls `unsubscribe` for a message with a `mail` target
- **THEN** the tool reports that this sender needs an email and nothing is sent

#### Scenario: Triage token
- **WHEN** an agent with a `triage` token calls `unsubscribe`
- **THEN** the tool reports that unsubscribing needs the Clean up level and nothing is sent
