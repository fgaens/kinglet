# app-shell Specification

## Purpose
Defines the frame of the Kinglet web client: the mail layout every screen lives in and how the client
shows its connection to the server.

## Requirements

### Requirement: Three-pane layout
The client SHALL render a sidebar (accounts and folders), a message list and a reader pane. On
viewports narrower than 768px it SHALL show one pane at a time.

#### Scenario: Desktop width
- **WHEN** the window is 1280px wide
- **THEN** sidebar, message list and reader are visible side by side

#### Scenario: Phone width
- **WHEN** the window is 390px wide
- **THEN** only one pane is visible and there is no horizontal page scroll

### Requirement: Mail navigation and reader actions
The sidebar SHALL offer New message and group mail views, follow-up queues, screening when
enabled and account folders. The reader and Feed SHALL size actions to the available pane.
Reply, Archive, Reply later, Ask when permitted and More SHALL stay available at the minimum reader width.
In the wide layout More SHALL expose secondary actions and their keyboard shortcuts.
The compact reader SHALL retain its bottom action bar and action sheet.

#### Scenario: Open Assistant beside a message
- **WHEN** the reader shrinks to 288px
- **THEN** message actions remain inside the pane and More opens within the viewport

### Requirement: Connection state
The client SHALL connect to the server's RPC endpoint on load, show whether it is connected,
connecting or disconnected, and reconnect automatically with backoff after a drop. When it has no
sign-in key, or a connection fails and the server rejects its key, it SHALL show a sign-in screen
that says to open the link Kinglet printed when it started.

#### Scenario: Server restart
- **WHEN** the server stops and starts again while the client is open
- **THEN** the indicator shows disconnected, then connected again without a page reload

#### Scenario: Not signed in
- **WHEN** a browser without a sign-in key opens `http://127.0.0.1:4870/`
- **THEN** it shows "Sign in to Kinglet" and says to open the link Kinglet printed when it started

### Requirement: Theme
The client SHALL follow the operating system's light or dark preference.

#### Scenario: Dark mode
- **WHEN** the OS is in dark mode
- **THEN** the client renders with the dark palette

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
