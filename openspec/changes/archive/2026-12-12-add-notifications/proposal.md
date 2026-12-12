## Why

nai only tells the user about new mail or a finished assistant reply when its window is in
front. Desktop notifications let the user work elsewhere and come back when something needs
them.

## What Changes

- The server streams notifications: new unread inbox mail (not from muted conversations), and
  assistant conversations that finished, need an approval, or failed.
- The web app shows them as desktop notifications while its window is in the background, after
  the user turns notifications on from the sidebar. Clicking one opens the message or
  conversation.

## Capabilities

### New Capabilities

- `notifications`: new-mail and assistant notifications, opt-in per browser.

### Modified Capabilities

None.

## Impact

- Contracts: `AppNotification`, `notificationContent`, RPC `notifications.events`.
- Server: `Notifier` service watching mail and agent events.
- Web: notification toggle in the sidebar footer, desktop notifications, click to open.
