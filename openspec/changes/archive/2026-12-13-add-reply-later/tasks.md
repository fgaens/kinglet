## 1. Contracts

- [x] 1.1 `replyLater.ts`: `ReplyLaterId`, `ReplyDraftStatus`, `ReplyLaterDraft`, `ReplyLaterEntry`, `ReplyLaterError`
- [x] 1.2 Scope `replyLater`; `MailEvent` `ReplyLaterChanged`
- [x] 1.3 RPCs `replyLater.list|add|remove|draft|draftAll|discardDraft`

## 2. Server

- [x] 2.1 Migration `0013_reply_later`: `reply_later`, `reply_later_message_ids`
- [x] 2.2 `MailStore`: entries with targets, add/join, remove, removal on reply, membership upkeep, synced Sent replies, scope `replyLater`, draft state
- [x] 2.3 `ReplyLater` service: add (Sent sync on), remove, check on `MessagesChanged`, events
- [x] 2.4 `MailComposer`: remove entries after a reply is sent
- [x] 2.5 `ReplyDrafts`: queue and worker over `OneShotTurns`, drafting prompt, startup cleanup
- [x] 2.6 RPC handlers and scope handling (`messages.list`, `loadOlder`)
- [x] 2.7 MCP tools `list_reply_later`, `add_to_reply_later`, `remove_from_reply_later`
- [x] 2.8 Tests: add/join/remove, two accounts, removal on own send and on synced Sent (and not for older replies or forwards), snooze hides and counts, target follows new mail, draft lifecycle (pending/ready/failed, draft all, never sends), MCP approvals, migration from `0012`

## 3. Web

- [x] 3.1 State: reply-later atoms, scope keys, `ReplyLaterChanged` invalidation
- [x] 3.2 Sidebar entry with count; Reply later view with draft states, Focus & Reply and Draft all
- [x] 3.3 Imbox strip; row toggle; reader toolbar toggle and `l` shortcut
- [x] 3.4 Triage: per-message add and "Add all to Reply later"
- [x] 3.5 Compose form extracted from `ComposeDialog`
- [x] 3.6 Focus & Reply overlay: reducer, conversation pane, composer with Reply / Reply all, Send / Skip / Done / Snooze / Exit, progress, drafts
- [x] 3.7 Tests: focus reducer, strip and counts, row toggle visibility, add-all selection, draft badges, shortcuts

## 4. Verification

- [x] 4.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` (and `pnpm test:it` with Docker) pass
- [x] 4.2 Run against GreenMail with a temporary `KINGLET_HOME` on port 4873 with fictional mail and fake drafts; screenshot the Reply later view, the Imbox strip and Focus & Reply with a draft
