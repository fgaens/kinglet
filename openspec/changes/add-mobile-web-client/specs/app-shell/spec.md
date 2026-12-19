## MODIFIED Requirements

### Requirement: Three-pane layout
The client SHALL render a sidebar (accounts and folders), a message list and a reader pane. On
viewports narrower than 768px it SHALL show one pane at a time. When the window is narrower than
600px, or narrower than 1024px on a device whose main pointer is a touch screen, it SHALL use the
compact layout: one screen at a time, Mailboxes, the message list, a message, the assistant or
Settings, starting at the message list, with Back in each screen's header, or Close for Settings
and the assistant. The message list SHALL
stay loaded while another screen covers it. The layout SHALL follow window size changes, such as
an iPad entering Split View, without losing the selected folder or message. Windows that are not
compact SHALL keep the layout above.

#### Scenario: Desktop width
- **WHEN** the window is 1280px wide
- **THEN** sidebar, message list and reader are visible side by side

#### Scenario: Phone width
- **WHEN** the window is 390px wide
- **THEN** only one pane is visible and there is no horizontal page scroll

#### Scenario: Narrow desktop window
- **WHEN** a desktop window with a mouse is 900px wide
- **THEN** sidebar, message list and reader are side by side as before, with no bottom bar and no
  Mailboxes button

#### Scenario: Phone in landscape
- **WHEN** an iPhone shows Kinglet at 844 by 390 pixels
- **THEN** the compact layout shows one screen

#### Scenario: iPad portrait
- **WHEN** an iPad shows Kinglet at 820 by 1180 pixels
- **THEN** the compact layout shows one screen

#### Scenario: iPad landscape
- **WHEN** an iPad shows Kinglet at 1180 by 820 pixels
- **THEN** sidebar, message list and reader are side by side

#### Scenario: Into Split View
- **WHEN** the user moves an iPad showing a message at 1180 pixels into half of a Split View at
  590 pixels
- **THEN** the same message is shown alone with Back

### Requirement: Connection state
The client SHALL connect to the server's RPC endpoint on load, show whether it is connected,
connecting or disconnected, and reconnect automatically with backoff after a drop. On the
administrative address, when it has no sign-in key, or a connection fails and the server rejects
its key, it SHALL show a sign-in screen that says to open the link Kinglet printed when it
started. On a remote address, when it has no device session or the session has ended, it SHALL
show a **Link this device** screen instead. That screen SHALL ask for a device name, defaulting
to the browser and operating system, show the code to type on the host while the request waits,
and say when pairing is not open on the host, when the request is denied and when it has
expired. It SHALL NOT mention or accept a sign-in link. In the compact layout, the client SHALL
show "Reconnecting…" when it has been disconnected for 2 seconds, and "Can't reach <host name>"
with the time of the last successful contact and Retry when it has been disconnected for 10
seconds or the device reports no network. While either message shows it SHALL keep showing what
it loaded and SHALL disable every action that changes mail or sends, and it SHALL NOT queue
changes. After
more than 30 seconds in the background, it SHALL reload the lists, counts and host health when it
returns to the front. On a remote address it SHALL keep the host's name and the time of the last
contact on the device, without any mail, and remove them when the session ends.

#### Scenario: Server restart
- **WHEN** the server stops and starts again while the client is open
- **THEN** the indicator shows disconnected, then connected again without a page reload

#### Scenario: Not signed in
- **WHEN** a browser without a sign-in key opens `http://127.0.0.1:4870/`
- **THEN** it shows "Sign in to Kinglet" and says to open the link Kinglet printed when it started

#### Scenario: Not linked
- **WHEN** a browser without a device session opens `https://home-mac.tailnet-example.ts.net`
- **THEN** it shows "Link this device" with a name field and no mention of a sign-in link

#### Scenario: Waiting for approval
- **WHEN** the user requests access on that screen
- **THEN** it shows the 6-digit code and says to type it in Kinglet on the host

#### Scenario: Pairing not open
- **WHEN** the user requests access while nobody has Link a device open on the host
- **THEN** the screen says to choose Link a device on the host first and keeps the name

#### Scenario: Approved
- **WHEN** the host approves the request
- **THEN** the client connects and shows the Inbox without a reload by the user

#### Scenario: Session revoked
- **WHEN** the device is revoked while the client is open
- **THEN** the client shows "Link this device" and no longer shows mail

#### Scenario: Short drop on a phone
- **WHEN** the socket closes and reconnects within 1 second on an iPhone
- **THEN** no connection message is shown

#### Scenario: Lost network on a phone
- **WHEN** an iPhone loses its network for 15 seconds while showing the Inbox
- **THEN** the Inbox stays visible with "Can't reach Home Mac · Last contact 14:32 · Retry" and
  Archive is disabled

#### Scenario: Back to the app
- **WHEN** the user returns to Kinglet on an iPhone after 10 minutes in the background, during
  which two messages were released
- **THEN** the lists reload and show the two messages

#### Scenario: Revoked while offline
- **WHEN** the iPhone is revoked on the host while it has no network, and the network returns
- **THEN** it shows "Link this device", no longer shows mail and has forgotten the host's name

## ADDED Requirements

### Requirement: Back navigation
In the compact layout, opening Mailboxes, a message, the assistant or Settings SHALL add a browser
history entry, and the in-app Back, the browser's Back and Safari's edge swipe SHALL return to the
previous screen. Switching Settings sections and choosing a folder SHALL NOT add entries. When
there is no Kinglet entry below the current screen, the in-app Back SHALL show the message list
instead of leaving Kinglet. The in-app Back SHALL always be shown. Screens SHALL switch without
slide animations. Outside the compact layout the history SHALL behave as before. Loading the
client with `#/message/<id>` SHALL open that message where it is now, as opening an alert does.

#### Scenario: Back from a message
- **WHEN** the user opens "Lunch on Friday?" from the Inbox on an iPhone and taps Back
- **THEN** the Inbox list is shown at the same scroll position

#### Scenario: Edge swipe in Safari
- **WHEN** the user swipes back from the left edge in Safari while a message is shown
- **THEN** the Inbox list is shown and Safari stays on Kinglet

#### Scenario: Settings and Back
- **WHEN** the user opens Settings from Mailboxes on an iPhone, switches to Appearance and taps
  Close
- **THEN** Mailboxes is shown, and the browser's Back then shows the list

#### Scenario: No Kinglet entry below
- **WHEN** an iPad showing a message at 1180 pixels moves into a 590-pixel Split View and the user
  taps Back
- **THEN** the list is shown and Kinglet stays open

#### Scenario: Keyboard on a wide window
- **WHEN** the user moves through ten messages with `j` in a 1280px window and presses the
  browser's Back
- **THEN** the browser leaves the mail view as it did before this change

#### Scenario: Message link
- **WHEN** the client loads `#/message/<id>` for a message a rule moved to the Archive
- **THEN** it shows the message in the Archive with "Moved to Archive by Newsletters"

#### Scenario: Link to a deleted message
- **WHEN** the client loads `#/message/<id>` for a message deleted for good
- **THEN** it shows the Inbox list and says "This message is no longer in Kinglet"

### Requirement: Phone viewport
In the compact layout the client SHALL cover the whole screen and SHALL keep its controls and text
clear of the status bar, the camera cutout and the home indicator, in portrait and landscape,
including Settings, compose and sheets. Its height SHALL follow the visible area while Safari's
toolbars move. The page itself SHALL NOT bounce; only lists, the reader and sheets scroll. The
client SHALL NOT disable pinch zoom.

#### Scenario: Notch in landscape
- **WHEN** the reader is shown on an iPhone in landscape
- **THEN** the subject and the bottom bar are clear of the camera cutout and the home indicator

#### Scenario: Drag past the end
- **WHEN** the user drags the reader past its end
- **THEN** only the reader scrolls and the header stays in place
