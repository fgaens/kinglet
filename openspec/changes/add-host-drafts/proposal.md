## Why

Compose keeps the draft only in React state. Closing a changed draft asks "Discard this message?"
and says "What you wrote is not saved anywhere." iOS can end a Home Screen app in the background at
any time, so a half-written reply on the iPhone is lost when the user switches to Safari to look
something up. [`add-mobile-web-client`](../add-mobile-web-client/design.md) left this as an open
question. Gmail, Outlook, Fastmail, Apple Mail, HEY and Spark all save drafts while you type, and
the draft follows you to your other devices.

The [linked mail host](../../ideas/linked-mail-host.md) already owns the profile, and the idea
document lists drafts among the things it keeps. Phase 6 saves drafts on the host, before mobile
push in phase 7, so an alert that opens a reply on the iPhone can be finished on the Mac.

## What Changes

- **Prerequisite fix**: a reply still sends, threaded, after its original was moved. Today the
  move gives the original a new row id and Send fails with "The message you are replying to is
  gone". Ships first as its own `fix`.
- **Drafts on the host**: a `drafts` table in the profile. The client makes the draft's id. A draft
  holds the account, To, Cc and Bcc as typed, the subject, the Markdown text with the quote and
  signature, the message it replies to with its headers, and the follow-up setting. It is created
  on the first change, not when compose opens.
- **Saving while typing**: 1 second after typing stops, at least every 5 seconds while typing, and
  at once when compose closes, Focus & Reply moves on, or the page goes to the background. Compose
  shows "Saved", "Saving…" or "Saved on this iPhone".
- **The host never refuses a save**: a save from an outdated version with different text, or for a
  draft sent or deleted elsewhere, is stored as a new draft "Copy from Jane's iPhone", and that
  device continues in the copy with a notice. An open compose without unsaved changes takes a newer
  version silently.
- **Close keeps the draft**: closing compose or Cancel on the phone keeps the draft without
  asking. **Delete draft** removes it after a confirmation.
- **A Drafts list**: a sidebar entry with the number of drafts, on the desktop and in the compact
  Mailboxes screen. Reply on a message that already has a draft reply opens that draft. Compose
  opens again when the app restarts after iOS ended it.
- **Safe send**: `drafts.send` is the final save and the send in one call. It runs on the host, not
  in the client's request, so a dropped connection does not stop it. The Message-ID is fixed and
  stored before SMTP. A retry returns the first result. After a crash the host looks the message
  up in Sent and only asks the user to check Sent when it cannot tell.
- **Quitting the Mac app** saves open drafts before the server stops.
- **A copy on the device**: every change is kept in `localStorage` within about 300 ms until the
  host acknowledges it, and saved with an ordinary save when the host answers again. Removed when
  the device session ends.
- **Focus & Reply** saves its reply the same way, and Exit no longer warns that the reply is lost.
- **Events**: `DraftsChanged` on `mail.events`. Drafts need only the `mail` device permission.

## Non-goals

- Copying drafts to the account's IMAP Drafts folder, or opening messages from that folder as
  Kinglet drafts. It stays a normal folder. A later change can reuse the IMAP `append` that the
  Sent copy already uses.
- Attachments. Compose has none today.
- Drafts made by agents, and MCP tools for drafts. Reply later's suggested reply stays a
  suggestion in Reply later.
- Merging edits from two devices. A conflicting save becomes a second draft.
- Queuing anything other than draft saves while disconnected. Sending offline stays disabled.
- Scheduled send and undo send.
- Reloading for a host update while compose is open. "Update ready · Reload" stays as it is.

## Capabilities

### New Capabilities

- `mail-drafts` — drafts on the host: saving, the copy rule, the Drafts list, reopening, safe
  send and discard, the device copy, limits and events.

### Modified Capabilities

- `mail-compose` — "Reply, reply all and forward": a reply threads after its original moved (the
  prerequisite fix).
- `reply-later` — "Focus & Reply" saves the reply as a draft and starts from an existing draft.
- `app-shell` — "Connection state" keeps unconfirmed drafts on the device while disconnected. From
  the unarchived `add-mobile-web-client` change.

## Impact

Four PRs, in this order: the prerequisite fix, host drafts, the device copy, Focus & Reply.

- `packages/contracts`: `replyHeaders` on `Draft`; `DraftId`, `DraftContent`, `SavedDraft`,
  `DraftCopy`, `DraftSaved`, `DraftSummary`, `DraftError`; RPCs `drafts.list`, `drafts.get`,
  `drafts.save`, `drafts.send` and `drafts.discard`, all `mail`; `DraftsChanged` on `MailEvent`.
- `apps/server`: the `loadOriginal` fallback; migration `0029_drafts`; `DraftStore` and
  `DraftSends`; `buildMime` takes a Message-ID; `SmtpSender` reports whether `DATA` started; a
  Sent lookup by Message-ID; start-up resolution of `sending` drafts; `RemoteCaller` carries the
  device's id and name.
- `apps/web`: `replyHeaders` from the reply openers; `draftId` in `ComposeState`;
  `state/drafts.ts`; `lib/drafts.ts` for the device copy; `forgetDevice` removes it;
  `DraftList.tsx` and the sidebar entry; the status line and copy notices; reopening after a
  restart; `window.kinglet.flushDrafts`; the Reply and Focus & Reply openers.
- `apps/desktop`: `before-quit` runs `flushDrafts` in each window, for at most 2 seconds, before
  stopping the server.
