## Why

[Device pairing](../add-device-pairing/proposal.md) gives a phone a private HTTPS address and its
own session, and [processed mail delivery](../add-processed-mail-delivery/proposal.md) makes the
Inbox on that address the sorted one. On an iPhone the web client is the desktop layout squeezed
to 390px: the reader's toolbar is cut off, the row menu is a positioned desktop menu, compose
hides Send under the keyboard, and Back leaves Kinglet. Phase 5 of the
[linked mail host](../../ideas/linked-mail-host.md) makes the Inbox usable on iPhone and iPad. This
change is the compact client. [`add-reader-triage-context`](../add-reader-triage-context/proposal.md)
ships before it and [`add-home-screen-app`](../add-home-screen-app/proposal.md) builds on it.

## What Changes

- **Compact layout** when the window is narrower than 600px, or narrower than 1024px on a touch
  screen: iPhones in both orientations and iPads in portrait, Split View and Slide Over. One
  screen at a time, Mailboxes → list → message, with Back always shown in the header. Every other
  window keeps today's layout, including Electron windows and desktop browsers from 600px.
- **Hash routes and history** in compact: `#/mailboxes`, `#/message/<id>`, `#/assistant` and
  Settings' `#/settings/<section>` share one history model. In-app Back returns to the list even
  when no Kinglet entry lies below, such as after an iPad leaves Split View. `#/alert/<arrivalId>`
  is reserved for phase 7. The list stays mounted, so Back keeps its scroll position.
- **Narrow reader** in compact: Back and the subject on top, and Archive, Delete, Reply, Reply
  later and More in a bottom bar. Wide HTML mail is scaled to the screen's width.
- **Action sheet** from a long press on a row or from More, built from the existing message menu,
  with submenus as a second page. Kinglet's own controls get 44px touch targets in compact.
- **Phone compose**: full screen, Cancel and Send in the header, following the visual viewport so
  Send stays above the keyboard, 16px fields, and Send disabled while offline.
- **Phone viewport**: `viewport-fit=cover`, safe-area padding, `dvh` heights and no page bounce.
- **Connection states** in compact: "Reconnecting…" after 2 seconds, then "Can't reach Home Mac ·
  Last contact 14:32 · Retry". Changes are disabled while disconnected and nothing is queued.
  After more than 30 seconds in the background the lists, counts and health reload.

## Non-goals

- The Home Screen app, the service worker, the install hint and the unreachable launch screen:
  `add-home-screen-app`.
- Swipe gestures, pull to refresh, a two-pane medium layout for iPads and 50-row paging. The idea
  document lists them as later work.
- A read-only access level. Cut from phase 5.
- Any change to windows outside compact. Their toolbar still clips below about 1150px, as today.
- A phone layout for agent conversations. A device with `assistant` gets today's panel full
  screen.
- Web Push and Kinglet Connect (phases 7 and 8). Offline mail, queued changes and undo.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-shell` — the compact layout, Back and hash routes, the phone viewport, and the
  reconnecting and offline states in "Connection state", which comes from the unarchived
  `add-device-pairing` change.
- `mail-reading` — the narrow reader.
- `mail-actions` — the action sheet and touch targets.
- `mail-compose` — phone compose.

## Impact

- `apps/web` only: a `useLayout()` hook, `AppShell` in compact, a small history module that also
  serves `settingsRoute.ts` in compact, the reader's bottom bar, an `ActionSheet` on Base UI's
  `Drawer` fed by `messageMenu()`, a compose sheet, the connection banner, `kinglet.lastHost` in
  `localStorage`, `viewport-fit=cover` and compact-only CSS.
- No contract, server or desktop change. Desktop windows from 600px wide, and every Electron
  window (minimum 800px), look and behave as today.
