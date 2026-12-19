## ADDED Requirements

### Requirement: Narrow reader
In the compact layout the reader SHALL show Back and the subject in its header and a bar at the
bottom with Archive, Delete, Reply, Reply later and More. A long press on Reply SHALL offer Reply
all and Forward. More SHALL offer every other message action. An HTML body wider than the reader
SHALL be scaled down to the reader's width, so that the page does not scroll sideways, and the
user SHALL still be able to zoom the page. Outside the compact layout the reader SHALL be as
before.

#### Scenario: Actions on a phone
- **WHEN** the user opens a message on a 390px wide iPhone
- **THEN** Archive, Delete, Reply, Reply later and More are at the bottom and every action is
  reachable without scrolling sideways

#### Scenario: Reply all
- **WHEN** the user long-presses Reply
- **THEN** a sheet offers Reply all and Forward

#### Scenario: Newsletter
- **WHEN** the user opens a newsletter laid out as a 600px table on a 390px wide iPhone
- **THEN** the whole width of the newsletter is visible and the page does not scroll sideways

#### Scenario: Desktop reader
- **WHEN** the user opens the same newsletter in a 1280px desktop window
- **THEN** the reader shows the toolbar in its header and does not scale the body
