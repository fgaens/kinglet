## Decisions

### Server runs as a bundled JS file in a utility process

The server normally runs from TypeScript source with Node's type stripping. Electron 45 ships
Node 24, which strips types too, but running from source would need the workspace's pnpm
`node_modules` inside the app, and Node refuses to strip types under `node_modules`.
`scripts/build.ts` therefore bundles `apps/server/src/bin.ts` with esbuild into
`dist/app/server/server.mjs` (ESM, `createRequire` banner for the CommonJS mail libraries).
SQLite is `node:sqlite`, so no native module needs rebuilding for Electron. The Claude Agent SDK
is inlined; the server always passes the `claude` found on `PATH`, so the SDK's own platform
binary is never needed.

`utilityProcess.fork` keeps the server inside the app's process tree: it has no Dock icon,
inherits the hardened-runtime signature and dies with the app. On quit the main process sends
`SIGTERM`, waits up to five seconds for the exit, then kills it.

| Variable | Value |
|---|---|
| `KINGLET_HOST` | `127.0.0.1` |
| `KINGLET_PORT` | `KINGLET_PORT` from the app's environment, else the port remembered from the last launch, else a free port |
| `KINGLET_WEB_DIST` | `<resources>/web` |
| `KINGLET_HOME` | passed through when set; the server defaults to `~/.kinglet` |
| `PATH` | login shell `PATH` merged with the inherited one |

The window opens once `GET /` answers 200. The port is remembered in the app's user data
(`server-port`) because the web client keeps preferences in origin-scoped `localStorage`; a
random port per launch would reset them. When the remembered port is taken, a new free port is
picked and remembered.

### Login-shell PATH

GUI apps get `/usr/bin:/bin:/usr/sbin:/sbin`. At startup the app runs `$SHELL -ilc` printing
`PATH` between markers (timeout 5 s), and merges it with the current `PATH` plus
`/opt/homebrew/bin` and `/usr/local/bin`. Failure keeps the fallback list.

### Navigation

The window only navigates within `http://127.0.0.1:<port>`; this includes `/oauth/callback`.
Any other `http(s)` URL - links with `target=_blank`, OAuth consent pages - opens with
`shell.openExternal`. The consent page redirects the browser to the loopback callback on the same
port, so the port stays on `127.0.0.1`.

### Packaging

`scripts/build.ts` stages `dist/app` with a minimal `package.json`, the main process bundle
(`main.cjs`, electron-updater inlined) and the server bundle; the web build goes to
`extraResources`. electron-builder packs that staging dir, so pnpm's `node_modules` layout never
reaches the app.

`scripts/dist.ts` calls electron-builder's API:

- mac target `dmg` + `zip`, arch `universal`.
- Without `CSC_LINK` it signs ad hoc (`identity: "-"`) without the hardened runtime and skips
  notarization, so the universal app still launches on Apple silicon.
- With `CSC_LINK` it signs with the hardened runtime and entitlements
  `build/entitlements.mac.plist` (JIT, unsigned executable memory); it notarizes when either the
  API key trio or the Apple ID trio is set.
- Electron fuses: `runAsNode`, `NODE_OPTIONS` and `--inspect` off, cookie encryption on, app
  loaded only from the asar.
- `publish` is GitHub `fgaens/kinglet`; `--publish always` is used only by the release workflow
  (draft release, `GH_TOKEN`).

### Updates

electron-updater checks GitHub Releases on launch and every 6 hours when the app is packaged.
Downloaded updates install on quit. A failed check is logged only. Squirrel.Mac refuses unsigned
updates, so unsigned builds simply do not update.

### Icon

`scripts/icon.ts` (`pnpm --filter @kinglet/desktop icon`) renders `assets/icon.svg` with `rsvg-convert` at the iconset sizes and builds
`build/icon.icns` with `iconutil`. The macOS icon keeps the artwork's rounded square inside the
standard 824/1024 safe area. The output is committed so CI and Linux machines don't need the tools.
