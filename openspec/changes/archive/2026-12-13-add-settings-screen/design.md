## Context

The web client has no router; `App` renders the three-pane `AppShell` plus dialogs. T3 Code shows
settings as a route modal (`/settings/<section>`) over the chat with a section sidebar. The desktop
app loads the server's web UI in a sandboxed window without a preload script. `server.getInfo`
already returns `version`, `dataDir` and `startedAt`, and `serverInfoAtom` queries it.

## Goals / Non-Goals

**Goals:** a settings surface that is addressable (deep link, Back closes it), reachable from
mouse, keyboard and the Mac menu, and easy to extend with sections.

**Non-Goals:** a router dependency, settings persistence, more than the About section.

## Decisions

### Hash route instead of a router

`#/settings/<section>` is parsed by `lib/settingsRoute.ts`. `#/settings` and unknown sections fall
back to the first section (`about`); any other hash means settings is closed. A
`useSyncExternalStore` hook reads it on `hashchange`. Opening sets `location.hash`, which pushes a
history entry so Back closes the overlay. Closing replaces the entry with the bare path
(`history.replaceState`) and emits a `hashchange` so the hook updates, leaving no stray `#` in the
URL. A hash keeps the server's static file serving unchanged and works on reload in both the
browser and the desktop window.

### Overlay built on Base UI Dialog

The overlay is a Base UI `Dialog` popup that fills the window below 1024px and is inset with a
backdrop above it, like T3's `AppRouteModal`. The dialog gives focus trapping and Esc handling.
Because it has `role="dialog"`, the mail shortcuts already ignore keys pressed inside it.

### Section registry

Sections are a typed list (`id`, label, icon, component). The nav and the hash parser both read it,
so adding a section is one entry.

### Desktop menu

`buildMenu` takes `onOpenSettings`; the item sits under About with accelerator `CmdOrCtrl+,`.
`main.ts` focuses (or creates) the window and runs `location.hash = "#/settings"` through
`webContents.executeJavaScript`, which needs no preload or IPC. If the window is still loading, the
hash is applied after `did-finish-load`.

## Risks / Trade-offs

- [Hash collisions] No other feature uses the hash today → the parser only claims `#/settings`.
- [executeJavaScript from main] Runs a fixed string in the app's own origin → no user input is
  interpolated.
