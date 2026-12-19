## MODIFIED Requirements

### Requirement: Opt-in desktop notifications
The web app SHALL show notifications as desktop notifications only after the user turns them on
from the sidebar bell or from Settings → Notifications and the browser grants permission, and only
while the window is hidden or unfocused. The switch SHALL be stored per device. Clicking a
notification SHALL focus the window and open the message or conversation. On iPhone and iPad, in a
browser and in the Home Screen app, the bell and the switch SHALL NOT be offered, because those
browsers show web notifications only through push.

#### Scenario: Turn on
- **WHEN** the user clicks the bell in the sidebar footer and grants permission
- **THEN** the bell and the Settings switch show notifications are on and stay on after a reload

#### Scenario: Earlier choice
- **WHEN** notifications were turned on from the bell before this change
- **THEN** the Settings switch shows them on

#### Scenario: Window in front
- **WHEN** a notification arrives while the window is focused
- **THEN** no desktop notification is shown

#### Scenario: Click
- **WHEN** the user clicks a new-mail notification
- **THEN** the window focuses and the reader shows that message

#### Scenario: Home Screen app
- **WHEN** the user opens Settings → Notifications in the installed app on an iPhone
- **THEN** no desktop notification switch is shown, and the new-mail policy and sender lists are
  shown as on other paired devices
