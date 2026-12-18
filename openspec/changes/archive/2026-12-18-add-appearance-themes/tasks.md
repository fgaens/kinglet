## 1. Web

- [x] 1.1 Theme palettes with a light and a dark variant (`lib/themes.ts`)
- [x] 1.2 Appearance store: parse, store, apply as CSS variables and `.dark`, follow the system (`lib/appearance.ts`)
- [x] 1.3 Pre-paint script in `index.html`; dark tokens in `styles.css` keyed on `.dark`
- [x] 1.4 Appearance section with mode switch and theme cards; register `#/settings/appearance`
- [x] 1.5 Group the Settings navigation like T3 Code (Preferences, Agents, Mail, Connections, More)
- [x] 1.6 Tests: stored values, mode resolution, applied variables, form, contrast of every variant

## 2. Verification

- [x] 2.1 Typecheck, lint, format, tests, `openspec validate --strict`
- [x] 2.2 Ran `pnpm dev` and checked Kinglet, Ocean, Dracula and Gruvbox in the app
