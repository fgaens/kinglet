## Why

Kinglet has no place for app-level configuration or information: the version and the data folder
are only visible in the server log, and upcoming account and OAuth management needs a home. A
Settings screen, modelled on T3 Code's settings modal, gives that home with room for more sections.

## What Changes

- A Settings overlay that covers the app, with a left section nav and a content pane, opened by the
  hash route `#/settings/<section>`. Esc, the close button or Back returns to the mail view.
- Entry points: a gear button in the sidebar footer next to the notification bell, the `,` mail
  shortcut, and in the Mac app a "Settings…" item in the Kinglet menu with Cmd+,.
- One section, About: app version, data folder (from `server.getInfo`), links to the GitHub
  repository and the license.

## Capabilities

### New Capabilities

- `settings`: the Settings overlay, its hash route and entry points, and the About section.

### Modified Capabilities

- `desktop-app`: the application menu gets a "Settings…" item.

## Non-goals

- Account management and OAuth client configuration (next change).
- Editable preferences, settings search, persisted settings storage.
- A client-side router library.

## Impact

- `apps/web`: new `components/settings`, `lib/settingsRoute.ts`, gear button in `AppShell`, `,` in
  `useMailShortcuts`.
- `apps/desktop`: `menu.ts` takes an `onOpenSettings` callback; `main.ts` sets the window's
  `location.hash`.
- No server or contract changes: `server.getInfo` already returns `version` and `dataDir`.
