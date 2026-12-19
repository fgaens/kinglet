## Context

| Data | Loaded by | Shown today |
| --- | --- | --- |
| triage label and reason (`MessageTriage`) | `triageAtom` (`triage.list`) | the list badge; the reason only in its `title` tooltip |
| Reply later entry with `draft` (`pending`, `ready` with text, `failed`) | `useReplyLater` (`replyLater.list`); `actions.replyLaterDraft` for the current message | the list's draft badge in the Reply later view; the text in Focus & Reply |
| compose prefill with draft, signature and quote | `composeFor` in `FocusReply.tsx` | Focus & Reply |

Both RPCs are classified `mail` in `rpcAccess.ts`, so every paired device already reads them.

## Goals / Non-Goals

**Goals:** the reader explains why a message is there and offers the ready reply, without
hovering and on every layout.

**Non-Goals:** see the [proposal](proposal.md).

## Decisions

### Placement

```
Lunch on Friday?
Jane Doe  jane@example.com                      Thu 18 Dec, 09:12
To: me
[Needs reply] Jane asks to move lunch to Friday        ← triage line
┌ Suggested reply ─────────────────────────────────┐
│ Friday works, see you at noon.                    │  ← first 6 lines
│                                  [Review and send]│
└───────────────────────────────────────────────────┘
Linked work · suggestion chips · body …
```

| Situation | Triage line | Card |
| --- | --- | --- |
| no triage result | none | as below |
| triaged | label badge (same colours as the list) and the reason; the label alone when the reason is empty | as below |
| conversation not in Reply later, or draft `failed` or none | — | none |
| draft `pending` | — | "Suggested reply · Drafting…" without the button |
| draft `ready` | — | the first 6 lines (`line-clamp-6`) and **Review and send**; "(older)" when `stale` |

### Review and send

`composeFor(detail, account, "reply", draftText)` moves to `lib/focusReply.ts`. The card calls it
for the entry's reply target, as Focus & Reply does, and opens the existing compose with that
draft. The message is not marked read by showing the card, and nothing is sent until the user
presses Send. The list badge keeps its tooltip on the desktop.

### Sequencing

Archive phases 1 to 4 first. This change modifies none of their requirements and can ship before
the other two phase 5 changes.

## Risks / Trade-offs

- **The reader gets taller on the desktop** → one line, and a card only for a ready draft.
- **A stale draft** → marked "(older)", as the list's badge already does.

## Migration Plan

None. Web only.

## Open Questions

None.
