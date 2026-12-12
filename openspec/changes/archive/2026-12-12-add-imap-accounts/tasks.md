## 1. Contracts

- [x] 1.1 Schemas: `Account`, `ProviderPreset` table, `Mailbox` + `MailboxRole`, `MessageSummary`, `MessageDetail`, `SyncStatus`, `MailEvent`, tagged errors; typecheck passes
- [x] 1.2 RPCs `accounts.list|add|remove|syncNow`, `mailboxes.list`, `messages.list|get|loadOlder`, `mail.events` (stream); typecheck passes

## 2. Server

- [x] 2.1 `SecretStore` (0700 dir, 0600 files); test permissions, read/write/delete
- [x] 2.2 Migration for accounts, mailboxes, messages, message_bodies; migration test passes
- [x] 2.3 `MailStore` repository (upserts, window queries, unified inbox, deletes); tests on in-memory SQLite
- [x] 2.4 `MailProviderAdapter` interface + `ImapAdapter` (imapflow) with role mapping and error classification; unit tests for mapping, integration test against GreenMail (skipped without Docker)
- [x] 2.5 `MailEvents` PubSub and `MailSync` per-account worker (initial sync, incremental, UIDVALIDITY reset, deletions, IDLE, backoff); tests with a fake adapter
- [x] 2.6 `MailAccounts` service: verify-then-save, duplicate check, remove with cascade; tests with fake adapter
- [x] 2.7 Body fetch + parse (mailparser) + cache + mark seen; test with a fixture message
- [x] 2.8 RPC handlers wired into the server layer; RPC test through `RpcTest`

## 3. Web

- [x] 3.1 Mail atoms (queries with reactivity keys, `mail.events` subscription invalidating them)
- [x] 3.2 Add-account dialog with presets and error display
- [x] 3.3 Sidebar: unified inbox, accounts, folders with unread counts, sync status and refresh
- [x] 3.4 Message list with unread/flag/attachment indicators and load-older
- [x] 3.5 Reader with sanitized sandboxed HTML, remote content toggle, plain-text fallback

## 4. Verification

- [x] 4.1 `pnpm typecheck`, `pnpm test`, `pnpm lint` pass; against GreenMail: add account, see inbox, open message (marked seen), new message appears without refresh
