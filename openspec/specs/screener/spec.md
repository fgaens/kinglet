# screener Specification

## Purpose
Defines the Screener: how Kinglet holds back mail from first-time senders until the user allows or
denies them, which senders skip it, and how the assistant can suggest decisions.

## Requirements

### Requirement: Sender decisions
The system SHALL keep one decision per normalized sender address (trimmed, lower case) across all
accounts: `pending`, `allowed` or `denied`, with the time it was made, and optionally an AI
suggestion. A decision the user made SHALL only change when the user changes it.

#### Scenario: Case-insensitive address
- **WHEN** the user allows `Jane@Example.com`
- **THEN** mail from `jane@example.com` is allowed

### Requirement: Grandfathering
When the Screener is turned on, every sender of local mail and every recipient of local sent mail
without a decision SHALL be allowed, except the user's own addresses. Turning it on SHALL NOT change
pending or denied senders. Mail already in an account's inbox when the account is added SHALL be
allowed too, and that account's sent mail SHALL be synced so its recipients count as written to.

#### Scenario: Turning it on
- **WHEN** the inbox holds mail from `jane@example.com` and the user turns the Screener on
- **THEN** `jane@example.com` is allowed and the Settings section reports one allowed sender

#### Scenario: Mail that arrives later
- **WHEN** after that a first message from `sales@example.org` arrives
- **THEN** `sales@example.org` is pending

#### Scenario: Turning it off and on again
- **WHEN** `sales@example.org` is pending and the user turns the Screener off and on again
- **THEN** `sales@example.org` is still pending

### Requirement: Bypass rules
Mail SHALL skip the Screener and its sender SHALL be allowed when the user has written to the
address or when the message replies to a message the user sent. Only mail in a Sent folder or sent
from Kinglet SHALL count as written by the user. Mail claiming to be from one of the user's own
addresses SHALL be screened like any other sender. A denied sender SHALL stay denied.

#### Scenario: Written to before
- **WHEN** the user sent mail to `john@example.com` and then mail from `john@example.com` arrives
- **THEN** it shows in the inbox

#### Scenario: Reply in the user's thread
- **WHEN** `sam@example.net` replies to a message the user sent
- **THEN** the reply shows in the inbox

#### Scenario: Mail that claims to be from the user
- **WHEN** inbox mail from `jane@example.com`, the user's own address, arrives that is not in the Sent folder
- **THEN** `jane@example.com` is pending and the mail does not count as written by the user

### Requirement: Hidden from the inbox
While the Screener is on, account inboxes, the Inbox, The Feed and Paper Trail SHALL only list mail
whose sender is allowed. Inbox unread counts SHALL leave out hidden mail. Mail SHALL never be deleted, and
turning the Screener off SHALL show all mail again.

#### Scenario: Pending mail is hidden
- **WHEN** mail from a pending sender arrives
- **THEN** the inbox does not list it and the Screener lists the sender

### Requirement: Screener view
The sidebar SHALL show "Screener" with the number of pending senders while the Screener is on. It
SHALL list each pending sender with name, address, message count, up to three subjects, the AI
suggestion, Allow with a choice of Inbox, The Feed or Paper Trail, and Deny. Allow SHALL preselect
the destination from the suggestion: person to the Inbox, newsletter to The Feed, receipt and
notification to Paper Trail, otherwise the sender's current destination. Opening a subject SHALL
show the message in the reader.

#### Scenario: Allow
- **WHEN** the user allows a pending sender
- **THEN** their mail shows in the inbox and the sender leaves the Screener

#### Scenario: Allow to The Feed
- **WHEN** `news@example.org` is suggested as a newsletter and the user clicks Allow
- **THEN** the sender is allowed and their mail is listed in The Feed

#### Scenario: Deny
- **WHEN** the user denies a pending sender
- **THEN** their mail stays hidden and the sender is listed under "Screened out"

### Requirement: Screened out
The sidebar SHALL show "Screened out" while the Screener is on, listing denied senders with their
mail and an Allow action.

#### Scenario: Change of mind
- **WHEN** the user allows a denied sender
- **THEN** their mail shows in the inbox again

### Requirement: Screened Out folder
With `moveScreenedOut` on, denying a sender SHALL move their inbox mail to the IMAP folder
`Screened Out`, created when missing, and later mail from denied senders SHALL be moved too.
Allowing the sender SHALL move it back to the inbox. With the setting off, nothing is moved.

#### Scenario: Folder is created
- **WHEN** the account has no `Screened Out` folder and the user denies a sender
- **THEN** the folder is created and holds the sender's mail, and the inbox on the server no longer
  does

#### Scenario: Move back
- **WHEN** the user allows that sender again
- **THEN** the mail is back in the server's inbox

### Requirement: AI suggestions
The user SHALL be able to ask the selected assistant to suggest a category for pending senders
without one: person, newsletter, receipt/transactional, notification or cold outreach, each with a
reason of one line. Suggestions SHALL NOT change decisions. Once suggestions exist, batch actions
SHALL allow all people to the Inbox, allow all newsletters to The Feed, allow all receipts and
notifications to Paper Trail, or deny all cold outreach.

#### Scenario: Suggest
- **WHEN** the user clicks Suggest and the assistant answers
  `[{"address":"news@example.org","category":"newsletter","reason":"Weekly digest"}]`
- **THEN** the sender shows "Newsletter" with "Weekly digest" and is still pending

#### Scenario: Batch
- **WHEN** two pending senders are suggested as people and the user clicks "Allow all people"
- **THEN** both are allowed and their mail is in the Inbox

#### Scenario: Batch to Paper Trail
- **WHEN** one pending sender is suggested as a receipt and one as a notification and the user
  clicks "Allow all receipts and notifications"
- **THEN** both are allowed and their mail is in Paper Trail

### Requirement: Screener shortcuts
In the Screener and Screened out views, `j` and `k` SHALL select the next and previous sender, `y`
SHALL allow the selected sender to its preselected destination and `n` SHALL deny it.

#### Scenario: Allow with y
- **WHEN** the Screener view is shown with a sender selected and the user presses `y`
- **THEN** the sender is allowed
