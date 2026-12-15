## Why

The sidebar, message list and assistant panel have fixed widths. Long folder names and subjects are
cut off on a large screen, and there is no way to give the reader more room.

## What Changes

- The right edge of the sidebar, the right edge of the message list and the left edge of the
  assistant panel can be dragged to resize the pane.
- The widths are remembered in the browser or the Mac app and restored on the next start.
- Double-click on an edge restores the default width; with focus on an edge the arrow keys resize.
- When the window gets too narrow, the panes shrink so the reader keeps a usable width.

## Non-goals

- Collapsing a pane by dragging it closed.
- Syncing widths between devices.
- Resizing in the one-pane layout below 768px.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-shell`: pane widths can be changed and are remembered.
