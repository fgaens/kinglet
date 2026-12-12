## 1. Contracts

- [x] 1.1 `Draft`, `SendResult`, `MoveTarget`, `FlagUpdate` schemas and `storesSentCopy` on presets; typecheck passes
- [x] 1.2 Pure `replies.ts` (reply, reply all, forward, quoting, threading headers); unit tests for recipients and headers
- [x] 1.3 RPCs `mail.send`, `messages.setFlags`, `messages.move`, `messages.delete`

## 2. Server

- [x] 2.1 `buildMime` with nodemailer `MailComposer`; test Message-ID, threading headers, Bcc not in headers
- [x] 2.2 Adapter: `send` (SMTP), `move`, `expunge`, `append`; fake server support; GreenMail integration test for send + Sent append + move
- [x] 2.3 `MailComposer` service (validate, send, Sent copy, mark answered); tests with fake server
- [x] 2.4 `MailActions` service (flags, move by role/folder, delete/expunge); tests with fake server
- [x] 2.5 RPC handlers

## 3. Web

- [x] 3.1 Compose dialog (account picker, To/Cc/Bcc, subject, body) with validation and error display
- [x] 3.2 Reader toolbar: reply, reply all, forward, archive, delete, flag, unread
- [x] 3.3 Keyboard shortcuts on list and reader, inactive in text fields

## 4. Verification

- [x] 4.1 `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm test:it` pass
