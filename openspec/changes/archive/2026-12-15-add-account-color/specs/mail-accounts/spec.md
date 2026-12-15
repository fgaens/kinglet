## ADDED Requirements

### Requirement: Account color
The system SHALL let the user choose one of eight colors for an account in Settings → Accounts, or
leave it on automatic, and SHALL store the choice with the account. An automatic account SHALL get
the color of its position, or the first color no other account uses when that one is taken. The
sidebar SHALL show the color next to the account's address, and message lists that combine accounts
SHALL mark each message with it. With a single account the color SHALL only be shown when the user
chose one. Setting the color of an account that does not exist SHALL fail with `notFound`.

#### Scenario: Choose a color
- **WHEN** the user picks teal for `jane@example.com`
- **THEN** the sidebar shows teal next to `jane@example.com`, its messages in the combined list are
  marked teal, and both still are after a restart

#### Scenario: Automatic color is taken
- **WHEN** the first account is set to sky, the automatic color of the second account
- **THEN** the second account gets another color

#### Scenario: Back to automatic
- **WHEN** the user picks "Auto" for an account
- **THEN** the stored color is removed and the account gets an automatic color again
