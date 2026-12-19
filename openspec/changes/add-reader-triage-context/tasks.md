## 1. Web

- [x] 1.1 Add the triage line under the reader's headers from `triageAtom`. Test in
  `reader.test.tsx` a `reply` message with its reason, an empty reason, an untriaged message, and
  the same line on a paired device without `assistant`.
- [x] 1.2 Move `composeFor` to `lib/focusReply.ts` and add the Suggested reply card. Test in
  `reader.test.tsx` the card for ready, stale, pending, failed and missing drafts, the six-line
  clamp, that Review and send opens compose as a reply to the entry's target with the draft above
  the quote and sends nothing, and that showing the card calls no `messages.setFlags`. Keep
  `replyLater.test.tsx` passing for Focus & Reply.

## 2. Documentation and verification

- [ ] 2.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test` and
  `openspec validate add-reader-triage-context --strict`. On the host's window and a paired
  browser, open a triaged question with a ready draft, review and send it, and open a message
  without triage.
