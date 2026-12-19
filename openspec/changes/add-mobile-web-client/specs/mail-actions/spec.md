## ADDED Requirements

### Requirement: Action sheet
In the compact layout, a long press on a message row, or More in the reader, SHALL open a sheet
from the bottom with the same actions as the message's context menu. Submenus such as Snooze and
Move to folder SHALL open as a second page with Back. A long press SHALL NOT select text in the
row or open the browser's callout. Kinglet's own controls in the compact layout SHALL offer a
touch area of at least 44 by 44 pixels; content inside a message body is not changed. The row's
Reply later button SHALL NOT be shown in the compact layout; the reader and the sheet offer it.
Outside the compact layout, rows SHALL keep the context menu as before.

#### Scenario: Long press
- **WHEN** the user presses a row for half a second on an iPhone
- **THEN** a sheet with Reply, Archive, Snooze, Reply later and the other message actions opens,
  and no text is selected

#### Scenario: Snooze from the sheet
- **WHEN** the user chooses Snooze in the sheet
- **THEN** the sheet shows the snooze times with Back

#### Scenario: More in the reader
- **WHEN** the user taps More in the reader's bottom bar
- **THEN** the same sheet opens for the shown message

#### Scenario: Touch targets
- **WHEN** the Inbox is shown in the compact layout
- **THEN** the Mailboxes button, Show on the Sorting line and each bottom bar button are at least
  44 by 44 pixels

#### Scenario: Context menu on a wide window
- **WHEN** the user right-clicks a row in a 1280px desktop window
- **THEN** the context menu opens at the pointer as before
