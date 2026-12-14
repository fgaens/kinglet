## Why

Newsletters and promotions carry a `List-Unsubscribe` header so a mail client can stop them
without the reader hunting for a link in the footer. Gmail, Apple Mail, Superhuman and Spark all
offer it; Kinglet only lets the user deny a sender in the Screener, which hides the mail but lets
the sender keep sending.

## What Changes

- The server reads `List-Unsubscribe` and `List-Unsubscribe-Post` when it fetches a message and
  keeps the best way to unsubscribe: a one-click request (RFC 8058), an unsubscribe email, or a
  web page.
- `messages.unsubscribe` performs the one-click request or sends the unsubscribe email from the
  account that received the message, and records when the user asked.
- The reader shows an Unsubscribe action on such messages, and the Screener offers "Deny &
  unsubscribe" for pending senders.

## Capabilities

### New Capabilities

- `mail-unsubscribe`: finding the unsubscribe target of a message, performing it, and where the
  client offers it.

### Modified Capabilities

None.

## Non-goals

- Unsubscribing in bulk or automatically, and an MCP tool for agents.
- Finding unsubscribe links in the message body when the header is missing.
- Re-reading mail that was fetched before this change: only mail fetched from now on has the
  action.
- Verifying that the sender honoured the request.

## Impact

- `packages/contracts`: `unsubscribe.ts`, `MessageDetail.unsubscribe`,
  `ScreenedSender.unsubscribeMessageId`, RPC `messages.unsubscribe`.
- `apps/server`: migration `0016_unsubscribe`, `mail/unsubscribe.ts` (header parsing),
  `mail/UnsubscribeTransport.ts` (guarded HTTPS POST), `mail/MailUnsubscribe.ts`,
  `parseMessage`, `MailStore`, `SenderStore`.
- `apps/web`: `components/mail/UnsubscribeControl.tsx`, reader header, Screener card.
