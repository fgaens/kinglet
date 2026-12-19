## Context

The remote listener from [`add-device-pairing`](../add-device-pairing/design.md) already serves the
full web client to a phone. [`AppShell`](../../../apps/web/src/components/shell/AppShell.tsx)
shows one pane below Tailwind's `md` (768px) and three above it, and keeps the active pane in
`useState`. Electron windows are at least 800px wide (`minimumSize` in `windowState.ts`).

What an iPhone at 390×844 and an iPad get today:

| Where | Today | Source |
| --- | --- | --- |
| Reader header | 14 icon buttons, about 470px, in a `shrink-0` toolbar beside the title. The title collapses and Flag and Mark unread are clipped by `overflow-hidden` | `Reader.tsx` `Toolbar` |
| Back | pane state in `useState`. Safari's Back and edge swipe leave Kinglet. A Home Screen app has no browser Back | `AppShell.tsx` |
| Settings history | `openSettings` pushes `#/settings/…` and `closeSettings` replaces it with the bare URL, so Back after closing lands on an identical entry and appears to do nothing | `settingsRoute.ts` |
| Reply Later on rows | `opacity-0 group-hover:opacity-100`: an invisible 36px tap target on every row | `MessageList.tsx` `ReplyLaterToggle` |
| Row menu | Base UI 1.9 opens the context menu after a 500ms touch, at the finger, with `min-w-56` submenus. iOS text selection and its callout compete with it | `MessageContextMenu.tsx` |
| Touch targets | `IconButton` 32×32, the Sorting line's Show 24px high, menu items about 30px | `Button.tsx`, `SortingStatus.tsx` |
| Compose | centered dialog, `max-h-[90dvh]`, `min-h-64` textarea, Send at the bottom under the keyboard. 14px fields make iOS zoom on focus | `Dialog.tsx`, `ComposeDialog.tsx`, `Field.tsx` |
| HTML mail | `table{max-width:100%}` does not shrink a 600px newsletter whose cells set widths. WebKit may size the frame to its content and scroll the page sideways | `EmailBody.tsx`, `sanitizeEmail.ts` |
| Connection | the status sits in the sidebar footer, hidden while the list or reader shows | `EnvironmentStatus.tsx` |
| Page bounce | `html` and `body` rubber-band and drag the whole app | `styles.css` |

| iPad window | Width | Today |
| --- | --- | --- |
| 11" portrait, 2/3 Split View | 800–834 | three panes. 240 + 384 + 288 = 912px of minimums, so all three shrink and the reader toolbar is clipped |
| 1/2 Split View on 11", 1/3, Slide Over | 320–590 | one pane, with the phone issues above |
| landscape, 13" portrait | 1024–1376 | three panes |

## Goals / Non-Goals

**Goals:** read and handle the processed Inbox on an iPhone and an iPad in portrait or in Split
View, with Back, reachable actions, a usable compose and a clear connection state. Change nothing
for windows outside compact.

**Non-Goals:** see the [proposal](proposal.md).

## Decisions

### When the compact layout applies

```
compact = (max-width: 599px), (max-width: 1023px) and (pointer: coarse)
```

| Window | Pointer | Layout |
| --- | --- | --- |
| iPhone portrait 390×844, landscape 844×390 | coarse | compact |
| iPad portrait 820×1180, 2/3 and 1/2 Split View, Slide Over | coarse | compact |
| iPad landscape 1180×820, 13" portrait 1024×1366 | coarse | today's three panes |
| desktop browser 900px, Electron 800–1023px | fine | today's three panes |
| desktop browser 600–767px | fine | today's one pane |
| desktop browser < 600px | fine | compact |

`useLayout()` reads the query through `matchMedia` and returns `"compact"` or `"wide"`. Compact
code paths and CSS are gated on it or on a matching `@custom-variant compact` in `styles.css`, so
the existing Tailwind breakpoints and classes stay as they are. jsdom tests stub `matchMedia`.

**Desktop changes in phase 5.** Electron and desktop browsers from 600px wide show nothing new from
this change. The only visible desktop change of phase 5 is the reader's triage line and Suggested
reply card from [`add-reader-triage-context`](../add-reader-triage-context/design.md). A desktop
browser narrower than 600px, which shows one pane today, gets the compact client. The non-visual
desktop effects of [`add-home-screen-app`](../add-home-screen-app/design.md) are listed there.

### Compact screens and one history model

| Screen | Hash | Header left |
| --- | --- | --- |
| list (start, the unified Inbox) | none | **Mailboxes** |
| Mailboxes (the sidebar, full screen) | `#/mailboxes` | Back |
| message | `#/message/<messageId>` | Back, with the list's title |
| assistant | `#/assistant` | today's panel, whose Close goes back |
| Settings | `#/settings/<section>` | Close, where today's dialog has it |
| reserved for phase 7 | `#/alert/<arrivalId>` | — |

One module, `lib/history.ts`, handles every compact screen, Settings included:

| Action | History |
| --- | --- |
| open a screen | `pushState` with `{ kinglet: depth + 1 }` |
| switch Settings section | `replaceState` |
| choose a folder in Mailboxes | the same as in-app Back: the list shows the folder and no entry is added |
| in-app Back or Close, with `history.state.kinglet > 0` | `history.back()` |
| in-app Back or Close with no Kinglet entry below (launched at `#/message/<id>`, or the layout became compact with a message open) | `replaceState` to the list |
| browser Back or Safari's edge swipe | `popstate` sets the screen from the hash |
| the shown message changes on the message screen (Archive selects the next one) | `replaceState` with the new id |
| the layout becomes compact with a message selected | `replaceState` to `#/message/<id>` |

The in-app Back is always shown and is the supported way back. Safari's edge swipe works in a
browser tab. The Home Screen app may have none, and nothing relies on it. Screens switch without
push or slide animations. Outside compact, routes are not written and `settingsRoute.ts` behaves
as today, so desktop history does not change. Loading `#/message/<id>` opens the message through
`messages.locate` in any layout, like a notification click: a moved message opens in its folder
with "Moved to Archive by Newsletters", a deleted one shows the list with "This message is no
longer in Kinglet" and drops the hash. Outside compact the link's hash otherwise stays as loaded.

The list stays mounted while the message, Mailboxes or the assistant is shown. It is hidden with
`invisible` and `inert` under the screen on top, so its scroll position and loaded pages survive
Back. Leaving the message screen clears the selection, so a later switch to the wide layout or
back to compact does not reopen a message the user already closed.

### Narrow reader

| Part | Compact |
| --- | --- |
| header | Back with the list's title, then the subject, and Ask assistant when the device has it |
| bottom bar | Archive, Delete (in the Trash: the Delete permanently confirmation), Reply (tap: reply; long press: sheet with Reply all and Forward), Reply later, More |
| More | the same action sheet as a long press on the row, every action of `messageMenu()`, plus Read aloud where the browser can speak |
| HTML body | when the frame document's `scrollWidth` exceeds the frame, CSS `zoom` on its `body` to the ratio, then measure the height again; the frame gets `width: 1px; min-width: 100%` so WebKit cannot widen it |

The triage line and Suggested reply card come from `add-reader-triage-context` and need no
compact work. Pinch zoom of the page stays available.

### Action sheet and touch targets

- A long press of 500ms on a row, or More, opens a Base UI `Drawer` from the bottom built from the
  same `messageMenu()` groups as the context menu. Snooze, Move to folder, Move sender and Notify
  open as a second page with Back.
- In compact, the row does not render Base UI's context menu trigger at all, so only the sheet
  opens. A `contextmenu` event on a compact row (Android's long press, a right click in a narrow
  desktop window) also opens the sheet. Rows get `select-none` and `-webkit-touch-callout: none`
  (the `touch-callout-none` utility). Message bodies stay selectable.
- Kinglet's own controls in compact get at least 44×44px: `IconButton`, `Button`, the bottom bar,
  sheet items, Sorting's Show, list headers, Mailboxes rows. Content inside a mail body is not
  changed. Tests assert the `compact:` size classes on these components.
- In compact, the row's Reply Later column is not rendered. The bottom bar and the sheet offer it.

### Compose on a phone

| Part | Decision |
| --- | --- |
| frame | full-screen sheet instead of the centered dialog |
| header | Cancel, the title, Send. Cancel asks before discarding a changed draft, like the dialog's close |
| position | `top: visualViewport.offsetTop` and `height: visualViewport.height`, updated on the visual viewport's `resize` and `scroll`, so the header stays above the keyboard when iOS pans the page. Without `visualViewport` the sheet is `100dvh` |
| body | fills the rest and scrolls; the message field takes the remaining height. Write and Preview, dictation, the account choice and Remind me stay |
| fields | 16px text, so iOS does not zoom: `compact:text-base` on `Field.tsx`'s shared control and on the message field, so every Kinglet text field in compact gets it. In compact, To, Cc and Bcc get `inputmode="email"`, `autocapitalize="off"`, `autocorrect="off"` and `spellcheck={false}`, not `type="email"`, whose validation rejects lists. Wide windows keep today's attributes |
| offline | Send disabled with "Offline" while a connection message shows; the draft stays |
| reconnect | the sheet and its text survive a socket reconnect, such as the host changing the device's assistant permission |
| layout change | the draft survives a switch between the sheet and the dialog, such as an iPad turning to landscape while writing |

`maximum-scale` and `user-scalable=no` are not used.

### Phone viewport

| Quirk | Decision |
| --- | --- |
| notch, Dynamic Island, home indicator, landscape insets | `viewport-fit=cover` in `index.html`. The `pt-safe`, `pb-safe` and `px-safe` utilities pad with `env(safe-area-inset-*)`: each compact screen pads its top, so its header sits below the status bar, and both sides; the list, Mailboxes, the assistant, Settings, the reader's bottom bar and sheets pad the bottom. Only compact elements carry them. The insets are 0 on desktops |
| `100vh` taller than the visible area in Safari | compact sets `html, body, #root` to `100dvh` |
| page bounce | compact sets `overscroll-behavior: none` on `html` and `body` and `contain` on scrollers |
| tap highlight | compact sets `-webkit-tap-highlight-color: transparent` and uses `active:` states |

The status bar style and `theme-color` belong to the installed app and are in
`add-home-screen-app`.

### Connection states

| State | Detected by | Compact shows |
| --- | --- | --- |
| connected | socket open | nothing |
| reconnecting | socket closed less than 10 seconds | after 2 seconds, "Reconnecting…" ("Connecting…" before the first connection) in a bar at the top of the screen. Change controls and Send are disabled |
| offline | `navigator.onLine` false, or reconnecting for 10 seconds | "Can't reach Home Mac · Last contact 14:32 · Retry" in the same bar. Data on screen stays. Change controls and Send are disabled |
| signed out or revoked | 401 | Link this device (phase 3) |

- One `useConnectionWatch()` in `App` turns the socket state and `navigator.onLine` into
  `connectionNoticeAtom`. The banner and `useChangesBlocked()` read it, and both apply in compact
  only, so wide windows show and disable nothing new.
- The bar sits above the screen's header, below the status bar, and takes over the screen's
  `pt-safe`. The headers belong to each list view, the reader and the assistant, so a bar under
  them would cover the first rows instead.
- Controls stay enabled for the first 2 seconds, so a short drop changes nothing on screen. From
  "Reconnecting…" on, these are disabled: the reader's bottom bar (Archive, Delete, Reply later),
  the sheet's items except Reply, Reply all, Forward, Show in folder, Search for sender and Copy
  sender address, the toolbar the Feed shows in compact and its Snooze, Move sender and
  Notifications menus, Triage and Add all to Reply later, Draft all, Mark all as read, Dismiss on
  follow-ups, Unsubscribe, the Screener's decisions and Suggest, and Send. Reply and More stay, so
  a draft can be started and read.
- Nothing is queued while disconnected. A change sent just before a drop may still reach the host;
  the lists reloaded after reconnecting show the outcome.
- Retry ends the current backoff wait, so the socket opens at once, and shows "Reconnecting…" for
  another 8 seconds. The reconnect schedule races each backoff delay against a Retry signal
  (`retryConnection()` in `rpc/client.ts`). Otherwise the existing backoff, capped at 5 seconds,
  stays. There is no forced reconnect on returning to the app.
- After the page was hidden for more than 30 seconds, `visibilitychange` to visible invalidates
  the lists and counts (the keys the resubscribe catch-up uses) and fetches `environment.get` for
  the health, because iOS may have frozen a socket that still looks open. This runs in compact and
  only while the socket counts as connected: a closed socket reloads through the existing
  resubscribe catch-up in `subscribe.ts` once it reconnects, and invalidating while it is closed
  would replace the lists on screen with errors.
- On the remote address the client keeps `kinglet.lastHost` in `localStorage`: host name,
  environment id and last contact time, written on the first connect and then at most once a
  minute while connected, also across reconnects. It is removed on sign-out, when the socket's
  device check answers 401, and when the page lands on Link this device. It holds no mail.
  `add-home-screen-app` reads it for the unreachable screen.

### Test strategy

| Level | What |
| --- | --- |
| jsdom | `test/support/viewport.ts` stubs `matchMedia`, `innerWidth`, `innerHeight` and `visualViewport`. Viewports: 390×844, 844×390 and 820×1180 coarse; 590×820 coarse; 1180×820 coarse; 900×700 and 1280×800 fine; 560×800 fine |
| tests | `layout.test.tsx`, `compactNavigation.test.tsx`, `actionSheet.test.tsx`, `reader.test.tsx`, `compose.test.tsx`, `connection.test.tsx`; the existing suites run unchanged at the default jsdom size as the desktop guard |
| manual | a real iPhone and iPad, task 1.1 and task 3.2 |

jsdom does no layout, so tests assert rendered screens, classes and handlers. Overflow, safe areas,
the keyboard and long press are checked on the devices.

### Requirements modified on top of unarchived changes

`app-shell` "Connection state" starts from [`add-device-pairing`](../add-device-pairing/specs/app-shell/spec.md).
"Three-pane layout" starts from `openspec/specs`. Apply this change after phases 3 and 4 are
archived; its deltas validate now.

## Risks / Trade-offs

- **iOS behaves differently than assumed** → task 1.1 checks the frame width, the keyboard and the
  visual viewport, long press against the callout, safe areas and a frozen socket on a real
  device before task 2.
- **iPad portrait gets one pane** → simpler and consistent with the phone. A two-pane iPad layout
  is later work.
- **The desktop reader toolbar stays clipped below about 1150px** → unchanged on purpose.

## Migration Plan

Web only. Ship after `add-reader-triage-context`. Rolling back restores today's layout.

## Open Questions

- Should an unsent compose draft survive iOS ending the page in the background? Keeping it means
  writing the draft, quoted original included, to `localStorage` until it is sent, discarded or
  the device signs out. This design keeps it in memory only.
