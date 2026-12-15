## ADDED Requirements

### Requirement: Resizable panes
The client SHALL let the user resize the sidebar, the message list and the assistant panel by
dragging their edge, wherever the pane has a fixed width next to another pane. Focus on an edge and
the left and right arrow keys SHALL resize it too, and a double-click SHALL restore its default
width. Each pane SHALL stay within a minimum and maximum width, and resizing SHALL leave the pane
that fills the rest of the window at least its minimum width. The widths SHALL be remembered in the
browser and restored on the next load; missing or invalid stored widths SHALL fall back to the
defaults. When the window is too narrow for the chosen widths the panes SHALL shrink without
horizontal page scroll.

#### Scenario: Drag the sidebar
- **WHEN** the user drags the right edge of the 240px wide sidebar 60px to the right
- **THEN** the sidebar is 300px wide and still is after a reload

#### Scenario: Reader keeps its minimum
- **WHEN** the user drags the message list edge to the right edge of the window
- **THEN** the list stops growing at its maximum or when the reader reaches its minimum width

#### Scenario: Restore the default
- **WHEN** the user double-clicks the edge of the message list
- **THEN** the message list is 384px wide

#### Scenario: Narrower window
- **WHEN** the user widened the panes at 1440px and narrows the window to 1024px
- **THEN** sidebar, message list and reader stay visible without horizontal page scroll
