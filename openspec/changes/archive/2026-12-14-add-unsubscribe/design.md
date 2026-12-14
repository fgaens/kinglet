## Context

`parseMessage` turns the fetched source into a `StoredBody` that `MailStore.saveBody` writes to
`message_bodies`. The inbox prefetches bodies, so new inbox mail has its source parsed soon after
it arrives. `MailComposer.send` sends from an account and stores the sent copy. The server makes
one other outbound HTTP call (the OAuth token endpoint), to a fixed host.

## Goals / Non-Goals

**Goals:** one action that stops a mailing list, using what the sender declared.

**Non-Goals:** scraping bodies, bulk runs, proof that it worked.

## Decisions

### One target per message, chosen at parse time

| Header content | Method | What Kinglet does |
|---|---|---|
| an `https:` URL and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` | `oneClick` | POST to the URL |
| a `mailto:` address | `mail` | send an email |
| an `https:` URL without the Post header | `link` | the client opens the page |

Preference is in that order. `http:` URLs are ignored: RFC 8058 requires HTTPS and a plain-HTTP
page is not worth opening from a mail client. The target is stored as JSON in a new nullable
column `message_bodies.unsubscribe_json`. Bodies stored before the migration keep `NULL`, which
reads as "no target"; refetching every cached message once is not worth the IMAP traffic.

### The one-click request cannot reach the local network

The URL comes from an email, so the request is the server acting on untrusted input. The
transport uses `node:https` with a `lookup` that refuses any name resolving to a loopback,
private, link-local or otherwise non-public address, and checks literal IP hosts the same way.
Because the check sits in the socket's own lookup, the address that was checked is the address
that is connected to. The request is a `POST` with body `List-Unsubscribe=One-Click`, form
encoded, no cookies or credentials, redirects not followed, 15 second timeout, response body
discarded. A 2xx answer counts as done; anything else is a failure the user sees.

The transport is its own service so tests replace it; the guard has its own unit tests.

### The unsubscribe email goes through the composer

`mailto:` targets may carry `subject` and `body`. Kinglet sends to the first address with that
subject (default "unsubscribe") and body (default "unsubscribe") through `MailComposer.send`, so
the mail leaves from the account that received the message and a copy lands in Sent, where the
user can see what was sent in their name. The client asks for confirmation first and names both
addresses, because this is the one path where Kinglet sends mail the user did not write.

### Requests are remembered per sender

Table `unsubscribe_requests (address, method, requested_at)`, keyed by the normalised sender.
`MessageDetail.unsubscribe.requestedAt` lets the reader show "Unsubscribe requested 14 Dec" on
every message of that sender, with the action still available. A `link` target is not recorded:
Kinglet cannot know whether the user finished on the page.

### Screener

`ScreenedSender.unsubscribeMessageId` is the newest message of the sender with a `oneClick` or
`mail` target. The card then shows "Deny & unsubscribe": the client calls `messages.unsubscribe`
first and denies when it settles, because denying may move the message and with it the stored
target. If unsubscribing fails the sender is still denied and the error is shown.

## Risks / Trade-offs

- A one-click POST confirms to the sender that the address is read → the same is true for every
  mail client offering this; the action only exists when the user presses it.
- Spam can carry a fake header → HTTPS only, public hosts only, no redirects, nothing from the
  response is used.
- Mail fetched earlier has no action → stated in the proposal; new mail gets it.
