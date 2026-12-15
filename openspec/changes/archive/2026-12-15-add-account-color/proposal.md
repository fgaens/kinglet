## Why

With several accounts the unified list marks each message with a color that follows the order of
the accounts. The user cannot choose it, and the sidebar does not show which color belongs to which
account.

## What Changes

- Settings → Accounts offers eight colors per account, and "Auto".
- The sidebar shows the color next to the account's address; the message list uses the same color.
- An account on "Auto" gets a color by its position, or the first free one when another account
  chose that color.

## Non-goals

- Free color values, colors per folder or per sender.
- Marking messages in The Feed, Paper Trail and an account's own folders.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `mail-accounts`: an account has a color.
