## 1. Desktop

- [x] 1.1 `apps/desktop` package with electron, electron-builder, electron-updater, esbuild
- [x] 1.2 Build script: bundle main process and server, stage the app, copy the web build
- [x] 1.3 Main process: single-instance lock, login-shell PATH, free port, server utility process, readiness wait, clean stop
- [x] 1.4 Window: remembered bounds, external links and OAuth consent in the default browser, app menus
- [x] 1.5 Auto-update with electron-updater from GitHub Releases
- [x] 1.6 Icon script `assets/icon.svg` → `build/icon.icns`
- [x] 1.7 electron-builder config: universal dmg + zip, hardened runtime, entitlements, signing/notarization from env only
- [x] 1.8 Unit tests for PATH merging, bounds restore and navigation rules

## 2. Repository

- [x] 2.1 Root scripts `desktop:dev`, `desktop:dist`; CI builds the desktop bundle
- [x] 2.2 `release.yml` on `v*` tags: macOS build, sign/notarize when secrets exist, draft release
- [x] 2.3 README "Mac app" section

## 3. Verification

- [x] 3.1 typecheck, lint, fmt, tests
- [x] 3.2 Build the unsigned `.dmg`, launch the packaged app with a temporary `KINGLET_HOME`, screenshot the UI, quit, confirm no server process remains
