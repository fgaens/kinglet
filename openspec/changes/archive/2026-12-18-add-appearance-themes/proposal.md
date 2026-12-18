## Why

Kinglet has one look that follows the operating system's light or dark setting. People who live in
an editor all day want their mail client to match it, and some want dark mail on a light system or
the other way around. T3 Code, the reference project, offers this in an Appearance settings tab.

## What Changes

- New Settings section "Appearance" (`#/settings/appearance`).
- The Settings navigation is grouped like T3 Code's sidebar: Preferences (Notifications,
  Appearance; no visible heading), Agents (Assistant), Mail (Screener, Destinations), Connections
  (Accounts, Agent access), More (About; no visible heading). Settings still opens on Accounts.
- Mode: System, Light or Dark. System follows the operating system and switches live.
- Themes, each with a light and a dark variant and a live preview card:
  - Kinglet (default), Ocean, Grove, Ember, Iris
  - Popular editor themes: GitHub, One (Atom), Dracula, Tokyo Night, Catppuccin, Nord, Gruvbox,
    Solarized, Rosé Pine
- The choice is stored per device in `localStorage` (`kinglet.appearance`) and applied by a small
  script in `index.html` before the first paint, so a reload doesn't flash the default colors.
- Dark mode moves from a `prefers-color-scheme` media query to a `.dark` class on `<html>`, so the
  `dark:` Tailwind variant now matches the dark colors.

## Non-goals

- Syncing the appearance across devices through the server.
- Custom themes, imported VS Code theme files, fonts or density.
- Restyling mail bodies, which keep their white card.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `settings`: new Appearance section.
