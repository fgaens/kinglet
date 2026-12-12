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

### Requirement: Connection state
The client SHALL connect to the server's RPC endpoint on load, show whether it is connected,
connecting or disconnected, and reconnect automatically with backoff after a drop.

#### Scenario: Server restart
- **WHEN** the server stops and starts again while the client is open
- **THEN** the indicator shows disconnected, then connected again without a page reload

### Requirement: Theme
The client SHALL follow the operating system's light or dark preference.

#### Scenario: Dark mode
- **WHEN** the OS is in dark mode
- **THEN** the client renders with the dark palette
