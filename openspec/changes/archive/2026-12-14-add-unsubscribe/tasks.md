## 1. Contracts

- [x] 1.1 `unsubscribe.ts`: method, info, result, error; `MessageDetail.unsubscribe`; `ScreenedSender.unsubscribeMessageId`
- [x] 1.2 RPC `messages.unsubscribe`

## 2. Server

- [x] 2.1 `mail/unsubscribe.ts`: parse the headers into a target; `parseMessage` uses it
- [x] 2.2 Migration `0016_unsubscribe`; `MailStore` reads and writes the target and the requests
- [x] 2.3 `UnsubscribeTransport` with the public-address guard
- [x] 2.4 `MailUnsubscribe` service, layer wiring, RPC handler
- [x] 2.5 `SenderStore.listSenders` fills `unsubscribeMessageId`

## 3. Web

- [x] 3.1 `UnsubscribeControl` in the reader with confirm for mail targets
- [x] 3.2 "Deny & unsubscribe" on the Screener card

## 4. Tests

- [x] 4.1 Header parsing and address guard
- [x] 4.2 Server: detail, one-click, mail, failures, Screener list
- [x] 4.3 Web: reader control and Screener card
