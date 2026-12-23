## 1. Contracts

- [x] 1.1 Add optional `markSeen` to the `messages.get` payload; verify `pnpm typecheck` passes for every package

## 2. Server

- [x] 2.1 Pass `markSeen` from the `messages.get` handler to `MailSync.getDetail`; verify with a test that `markSeen: false` returns the body and leaves an unread message unread, and that omitting it still marks it read

## 3. Web: actions on a target

- [x] 3.1 Turn `useMessageActions` into `useMessageActionsFor(target)` with `useMessageActions()` as `useMessageActionsFor(current)`; verify the existing web tests and `apps/web/test/shortcuts.test.ts` still pass
- [x] 3.2 Change `removeFromView` to the rule from the design (snapshot and `leaves`; move the selection only when it is unchanged and leaves) and route Reply later removal in the Reply later view through it; verify with tests for archiving another message, archiving the selected one, moving the selected message's sender from another row, the last message, a selection changed before the action finished, a list that refreshes late, and removing an unselected Reply later entry
- [x] 3.3 Add a non-marking detail fetch (`messages.get` with `markSeen: false`, outside `messageDetailAtom`) and use it for reply, reply all and forward on a target; drop a result that arrives after another composer opened; verify with tests on a cold cache that the composer opens with the quoted text, no `messages.get` without `markSeen: false` is sent, and a late result does not replace a newer composer
- [x] 3.4 Return the new entry ids from `useReplyLater.addMessages`; verify `apps/web/test/replyLater.test.tsx` passes and its callers compile
- [x] 3.5 Add `moveToFolder(mailboxId)`, `markJunk` and `notJunk` on `MoveTarget`; verify with tests that an inbox message moves to "Receipts", to Junk and back to the inbox, and that "This account has no junk folder" is shown on failure

## 4. Web: context menu

- [x] 4.1 Move the snooze, destination and notify option lists out of `SnoozeMenu`, `MoveSenderMenu` and `NotifyMenu` into shared components; add toolbar tests for snoozing and moving a sender first, and verify they pass before and after the move
- [x] 4.2 Add `components/mail/MessageContextMenu.tsx` on Base UI `ContextMenu` with the items component mounted only while open, and `MessageMenuHost` for the delete confirmation; wrap `MessageRow` (message list, search, Paper Trail) and the Feed cards, with a highlight while the menu is open; verify with a test per view that a right-click opens the menu on the clicked message, does not select it and leaves it unread
- [x] 4.3 Add the items and groups from `specs/mail-actions/spec.md` with shortcut hints, the hidden sender items, and the Snooze, Move to folder, Move sender to and Notifications from sender submenus; verify with tests for the order, a message without sender, an iCloud message listing only iCloud folders, a Gmail message without "All Mail" and "Starred", and duplicate folder names showing their path
- [x] 4.4 Add Draft reply with AI with its states in the order ready, pending, agent availability, the stale-draft notice, the failed-draft notice, and Discard AI draft; verify with tests for a message outside the pile, a failed draft request, a pending draft without an agent, no agent with and without a ready draft, a stale draft, and opening a ready draft without any `messages.get` that marks read
- [x] 4.5 Add `useSearch.searchFor` with the `SearchBar` remount key, move the sidebar's folder selection to `useOpenFolder`, and add Search for sender, Copy sender address and Show in folder; verify with tests for search from The Feed and from an open search with uncommitted text (text replaced, never searched, filters reset, Escape back to The Feed), the clipboard notice, and Show in folder for a result outside the folder's loaded page, an unsynced folder and phone width
- [x] 4.6 Make the items follow the message: Unsnooze, Delete permanently with confirmation bound to the message id, Delete disabled while the folder role is unknown, Not junk, no Archive in the folder Archive moves to; verify with tests for a Trash search result, a Junk message, a snoozed search result, unloaded mailboxes, and an account without archive folder
- [x] 4.7 Open the menu with the ContextMenu key and Shift+F10 on a focused row, anchored to the row, with the first item focused; verify with tests that Shift+F10, down and Enter run Reply all, Escape returns the focus to the row, `e` while the menu is open archives nothing, and the menu closes when its message leaves the list

## 5. Verification

- [x] 5.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check` and `pnpm test`
- [x] 5.2 Smoke test in the desktop app and in the browser: right-click an unread inbox message while another is open, archive it, mark one unread, snooze one, move one to a folder, reply to one without reading it, and open the menu with Shift+F10
