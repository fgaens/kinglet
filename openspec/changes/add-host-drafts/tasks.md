Groups 1, 3, 4 and 5 are each their own PR, in that order. Group 2 runs before group 3 and changes
no code. Group 6 closes the change.

## 1. Prerequisite PR (`fix`): a reply survives its original moving

Today a move deletes the original's row and Send fails with "The message you are replying to is
gone". This ships on its own, before drafts.

- [x] 1.1 Contracts: add the optional `replyHeaders` to `Draft`. Test the round-trip and that a
  `Draft` without it still decodes in `compose.test.ts`.
- [x] 1.2 Server: in `MailComposer.loadOriginal`, fall back to a row with that Message-ID in the
  same account outside Sent and Drafts, then to `replyHeaders` without marking answered; remove
  Reply later entries by the same headers. Test in `compose.test.ts` a reply after
  `messages.move`, after a permanent delete, and without `replyHeaders` failing as today.
- [x] 1.3 Web: fill `replyHeaders` in Reply, Reply all, `composeFor` and Focus & Reply. Test in
  `compose.test.tsx` that the send payload carries them.

## 2. Prove the save on a real iPhone

- [ ] 2.1 In the installed Home Screen app on a real iPhone over the tailnet, with a scratch page
  that sends a WebSocket message and writes `localStorage` on change, `visibilitychange` and
  `pagehide`, record: whether the message reaches the host when switching apps 300ms after typing,
  when locking the phone, and when swiping the app away; whether `localStorage` written 300 ms
  after a change survives iOS ending the app and a device restart; the `localStorage` quota for one
  origin; and whether `crypto.randomUUID` is available. Update the design before group 3 if any
  result differs.

## 3. PR: drafts on the host

- [x] 3.1 Contracts: add `DraftId`, `DraftContent`, `SavedDraft`, `DraftCopy`, `DraftSaved`,
  `DraftSummary` and `DraftError`, the RPCs `drafts.list`, `drafts.get`, `drafts.save`,
  `drafts.send` and `drafts.discard`, and `DraftsChanged` on `MailEvent`. Test in
  `drafts.test.ts` each round-trip, the `DraftId` UUID check and `preview` stopping at the first
  quoted line, and in `rpcAccess.test.ts` that the five RPCs are `mail`.
- [x] 3.2 Server: add migration `0029_drafts` and `DraftStore` with the save rule, the header
  re-read on a new reply target, the limits on every save, tombstones and the daily purge. Test in
  `drafts.test.ts` each row of the save rule, the copy reasons, a repeated first save, the header
  re-read, each limit, cascade on account removal, the 30-day purge and the migration on an
  existing profile.
- [x] 3.3 Server: add the device's id and name to `RemoteCaller` and the drafts handlers with
  `DraftsChanged`. Test in `remoteSocket.test.ts` that a mail-only device saves, lists and sends
  with its name as `updatedOn`, and in `rpc.test.ts` that a local save uses the environment name.
- [x] 3.4 Server: add `DraftSends` with the claim transaction, the host-scoped fiber, the
  Message-ID passed to `buildMime`, `send_stage`, the before- and after-`DATA` split in
  `SmtpSender`, the Sent lookup by Message-ID and the start-up resolution before RPCs open. Test in
  `draftSend.test.ts` a retry with the same content returning the first result with one SMTP call,
  a retry while sending joining the fiber, a client disconnect not stopping the send, two devices
  with the same and with different text, a login failure reopening, a failure after `DATA` found
  and not found in Sent, each start-up row, and in `buildMime.test.ts` the given Message-ID.
- [x] 3.5 Web: add `draftId` to `ComposeState` and `state/drafts.ts` with the timers, one save in
  flight, saving on close, `visibilitychange` and `pagehide`, the status line, the copy notices, the
  silent update and `window.kinglet.flushDrafts`. Test in `drafts.test.tsx` the timers with fake
  time, no draft for an untouched reply, the id surviving a layout switch without a second save,
  each status text and copy notice, and in `compose.test.tsx` that close keeps the draft with
  "Draft saved", Delete draft asks first, and "not saved anywhere" is gone.
- [x] 3.6 Web: send through `drafts.send`, add the Drafts sidebar entry and count, `DraftList.tsx`
  as list view `drafts`, opening a draft in the dialog and in the compact sheet, Reply and the
  suggested reply opening an existing draft, and `kinglet.openDraft` reopening compose after a
  restart. Test in `drafts.test.tsx` the list rows, the compact Mailboxes entry, Reply opening the
  draft by row id and by Message-ID, a repeated send showing "Message sent", and reopening within
  and after 24 hours.
- [x] 3.7 Desktop: run `flushDrafts` in each window from `before-quit`, for at most 2 seconds,
  before `manager.quit()`. Test in `lifecycle.test.ts` the order, the 2-second cap and a window
  without the function.

## 4. PR: the device copy

- [x] 4.1 Web: add `lib/drafts.ts` with the copy written about 300 ms after a change and at once on
  `visibilitychange` and `pagehide`, removal on acknowledgement, the save of each entry on connect,
  the environment check and the quota failure, and replace group 3's "Not saved yet · retrying"
  with "Saved on this iPhone" ("this Mac", "this iPad", "this device") once the copy is written.
  Test in `draftCopy.test.ts` each case, including a copy for a draft sent and one deleted
  elsewhere becoming a new draft.
- [x] 4.2 Web: remove `kinglet.drafts` and `kinglet.openDraft` in `forgetDevice`. Extend
  `homeScreen.test.tsx` and `connection.test.tsx` with the revoked-while-offline scenario and the
  Writing while offline scenario.

## 5. PR: Focus & Reply

- [x] 5.1 Web: make Focus & Reply keep `draftId` in `ReplyPane`'s state across restarts, save its
  reply, keep it on Skip, Done, Snooze and Exit with "Reply kept in Drafts", drop the Exit warning,
  start from an existing draft and change `replyToMessageId` when it retargets. Extend
  `replyLater.test.tsx` with the Skip keeps the reply, Exit while writing and Draft from the iPhone
  scenarios, and a retarget that saves the new reply target once.

## 6. Documentation and verification

- [x] 6.1 Document drafts on the host, copies and the device copy in the README. Mark phase 6 done
  in `openspec/ideas/linked-mail-host.md`.
- [ ] 6.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test` and
  `openspec validate add-host-drafts --strict`. On a real iPhone in the Home Screen app over the
  tailnet, by hand: start a reply and switch to Safari at once; swipe Kinglet away and open it
  again; write a reply with Tailscale off, close the app, turn Tailscale on and open it; finish an
  iPhone reply on the Mac and send it; edit one draft on both devices; press Send and turn on
  flight mode right after; revoke the iPhone while it holds an offline draft. On the Mac, type
  and press Cmd+Q at once, then reopen.
