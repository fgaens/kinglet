## 1. Web

- [x] 1.1 `lib/settingsRoute.ts`: section ids, `parseSettingsHash`, `settingsHash`, `openSettings`, `closeSettings`, `useSettingsSection`
- [x] 1.2 `components/settings/SettingsOverlay.tsx`: Base UI dialog overlay, section nav, close button, Esc
- [x] 1.3 `components/settings/AboutSection.tsx`: version, data folder with copy, repository and license links
- [x] 1.4 Gear button in the `AppShell` sidebar footer next to `NotificationToggle`
- [x] 1.5 `,` opens Settings in `shortcutFor`
- [x] 1.6 Tests: hash parsing, open/close and Back, overlay closes on Esc and close button, About content, `,` shortcut

## 2. Desktop

- [x] 2.1 `buildMenu` takes `onOpenSettings`: "Settings…" with `CmdOrCtrl+,` under About
- [x] 2.2 `main.ts` shows the window and sets `location.hash` to `#/settings` (after load if still loading)
- [x] 2.3 Test the script that sets the hash

## 3. Verification

- [x] 3.1 `pnpm lint`, `pnpm typecheck`, `pnpm fmt:check`, `pnpm test` pass
- [x] 3.2 Run the web build against a temporary `KINGLET_HOME` and screenshot the About section
