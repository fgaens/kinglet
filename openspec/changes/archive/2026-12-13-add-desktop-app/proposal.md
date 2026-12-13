## Why

Kinglet runs as a local server plus a browser tab. Users who want a normal Mac app have to start
the server themselves (or keep a launch agent) and keep a tab open. A packaged app that starts the
server, shows the UI in its own window and updates itself removes that setup.

## What Changes

- New `apps/desktop` (`@kinglet/desktop`): an Electron shell that starts the bundled Kinglet server
  on `127.0.0.1` with a free port, waits until it answers, and opens a window on it. The server
  stops when the app quits. Only one instance runs at a time.
- The server is bundled to one JavaScript file with esbuild and runs in an Electron utility
  process; the built web client ships next to it.
- The app resolves the login shell's `PATH` at startup so the `claude` and `codex` CLIs are found.
- Standard macOS menus (About, Edit, View, Window, Help → GitHub), remembered window bounds,
  external links and OAuth consent pages open in the default browser.
- Icon generated from `assets/icon.svg` into `.icns` by a script.
- electron-builder packaging into a universal `.dmg` and `.zip` (`app.kinglet.desktop`,
  "Kinglet"); signing with the hardened runtime and entitlements, and notarization, only when
  the secrets are present; unsigned otherwise.
- Auto-update from GitHub Releases with electron-updater.
- `release.yml`: on a `v*` tag, build on macOS, sign/notarize when secrets exist, upload to a
  draft GitHub Release.
- Root scripts `desktop:dev` and `desktop:dist`; README section "Mac app".

## Capabilities

### New Capabilities

- `desktop-app`: the packaged macOS app - server lifecycle, window, menus, updates, packaging.

### Modified Capabilities

None.

## Non-goals

- Windows and Linux builds.
- A settings screen, tray icon, deep links or a custom protocol.
- Speech recognition inside Electron (the web app's dictation relies on the browser's
  `SpeechRecognition`, which Electron does not provide).
- Changes to the server or web app.

## Impact

- New dev dependencies in `apps/desktop`: electron 45, electron-builder, electron-updater, esbuild.
- New workflow `.github/workflows/release.yml`; existing CI unchanged apart from building the
  desktop bundle in `pnpm build`.
- Release secrets (names only): `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY`,
  `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` (or `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`,
  `APPLE_TEAM_ID`).
