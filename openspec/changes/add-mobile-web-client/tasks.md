## 1. Prove the iPhone layout

- [ ] 1.1 On a real iPhone and iPad (Safari, current and previous major iOS and iPadOS), open a
  scratch page through Tailscale Serve and record: whether a sandboxed `srcdoc` frame with a 600px
  table widens the page and whether `width: 1px; min-width: 100%` with `zoom` fits it; the
  safe-area insets in both orientations with `viewport-fit=cover`; how `visualViewport` `height`,
  `offsetTop`, `resize` and `scroll` behave when the keyboard opens and the page pans; whether a
  500ms long press on a `select-none` row with `-webkit-touch-callout: none` shows any callout;
  whether Safari's edge swipe pops a `pushState` entry; and whether a socket that looks open after
  1 and 10 minutes in the background still delivers events. Update the design before task 2 if any
  result differs.

## 2. Web

- [x] 2.1 Add `useLayout()` with the compact query, the `compact` custom variant and
  `test/support/viewport.ts`. Make `AppShell` show one compact screen at a time with the list
  kept mounted under `invisible` and `inert`, and leave the wide layout untouched. Test in
  `layout.test.tsx` each viewport of the design's table, the Split View resize keeping the
  selected message, and that 900×700 and 1280×800 fine render exactly the panes and classes of
  today.
- [x] 2.2 Add `lib/history.ts` with depth-marked entries, the compact routes, the always-shown
  Back, the replace-to-list fallback and Settings' routes in compact, and open `#/message/<id>`
  through `messages.locate` on load. Test in `compactNavigation.test.tsx` every Back navigation
  scenario, including Settings section switches, the Split View case, the deleted message, the
  kept scroll position, and in `settingsRoute.test.ts` that outside compact opening and closing
  Settings calls the same history methods as today.
- [x] 2.3 Add the compact reader with the bottom bar, Reply's long press, More and the fitted HTML
  body. Test in `reader.test.tsx` the bar's actions, the Reply sheet, the frame's `width` and
  `zoom` for a stubbed `scrollWidth`, and that a 1280px window keeps today's toolbar and no zoom.
- [x] 2.4 Add the `ActionSheet` on Base UI's `Drawer` from `messageMenu()` with submenu pages,
  the long press on rows without Base UI's touch trigger, `select-none` and the callout rule,
  the 44px `compact:` sizes on Kinglet's controls, and no Reply later column in compact. Test in
  `actionSheet.test.tsx` the long press, a short press that opens the message, Snooze as a second
  page, More, the size classes on `IconButton`, `Button`, Show and the bottom bar, and that a
  right click at 1280px still opens the context menu.
- [x] 2.5 Add the compose sheet with the visual viewport tracking, 16px fields, the address field
  attributes and Offline. Extend `compose.test.tsx` with each phone compose scenario under the
  compact viewport, including a reconnect that keeps the draft, and keep the desktop dialog tests.
- [x] 2.6 Add `viewport-fit=cover`, the compact safe-area paddings, `dvh` heights,
  `overscroll-behavior` and the tap highlight rule. Test that the compact headers, bottom bar and
  sheets carry the safe-area classes and that the wide shell does not.
- [x] 2.7 Add the compact connection banner, Retry, the disabled change controls and Send, the
  list reload after more than 30 seconds hidden, and `kinglet.lastHost`. Test in
  `connection.test.tsx` the 2- and 10-second states, `navigator.onLine` false, no message for a
  1-second drop, the reload after 31 seconds and none after 20, `kinglet.lastHost` written at most
  once a minute and removed on sign-out and on a 401, and that the wide layout shows no banner.

## 3. Documentation and verification

- [x] 3.1 Document using Kinglet on iPhone and iPad in a browser in the README.
- [ ] 3.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm fmt:check`, `pnpm test` and
  `openspec validate add-mobile-web-client --strict`. On a background host with automatic triage
  and an archive rule, in Safari on a real iPhone and iPad over the tailnet: read a released
  question with its reason and suggested reply and send it with the keyboard up, archive from the
  bottom bar, long-press for the sheet, open a 600px newsletter, rotate to landscape, use 1/3, 1/2
  and 2/3 Split View and Slide Over on the iPad, switch from Wi-Fi to cellular, lock the phone for
  10 minutes and return, and turn Tailscale off and on while the Inbox shows. Check that the
  host's window, the desktop app at 800 and 1280px and a desktop browser at 900px look and behave
  as before apart from the reader's triage line.
