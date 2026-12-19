## Why

Kinglet explains new mail in two places that the reader never shows. Triage's reason, "Jane
asks to move lunch to Friday", sits only in the `title` tooltip of the label badge in the list
([`TriageBadge`](../../../apps/web/src/components/mail/TriageBar.tsx)), so touch screens never show
it. A ready reply draft shows only in Focus & Reply. The private pilot of the
[linked mail host](../../ideas/linked-mail-host.md) promises that tapping an alert shows **Needs
reply**, the reason and the suggested draft. This change puts both in the reader, on every layout.
It ships first, ahead of [`add-mobile-web-client`](../add-mobile-web-client/proposal.md) and
[`add-home-screen-app`](../add-home-screen-app/proposal.md).

## What Changes

- The reader shows a **triage line** under the headers: the label and the reason, for example
  "Needs reply · Jane asks to move lunch to Friday". There is no line for untriaged mail.
- When the conversation is in Reply later with a ready draft, the reader shows a **Suggested
  reply** card with the first six lines and **Review and send**. Review and send opens compose
  with the draft above the quoted original, as Focus & Reply does. It never sends by itself.
  "Drafting…" shows while a draft is pending. A failed or missing draft shows no card.
- Both work for every client and every paired device. They read `triage.list` and
  `replyLater.list`, which are already loaded and allowed with `mail`.

## Non-goals

- Requesting a draft from the reader. Drafting stays in Reply later and Focus & Reply.
- Changing how triage labels mail or how drafts are made.
- Phone layout work. That is `add-mobile-web-client`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-triage` — the reason shows in the reader.
- `reply-later` — the suggested reply shows in the reader.

## Impact

- `apps/web`: a `TriageLine` and a `SuggestedReply` component in `Reader.tsx`, and
  `composeFor` from `FocusReply.tsx` moved to `lib/focusReply.ts` so both use it.
- No contract, server or desktop change. This is the only visible change on the desktop in
  phase 5.
