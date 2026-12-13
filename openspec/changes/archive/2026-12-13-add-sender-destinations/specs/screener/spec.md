## MODIFIED Requirements

### Requirement: Hidden from the inbox
While the Screener is on, the inbox, the Imbox, The Feed and Paper Trail SHALL only list mail whose
sender is allowed. Inbox unread counts SHALL leave out hidden mail. Mail SHALL never be deleted, and
turning the Screener off SHALL show all mail again.

#### Scenario: Pending mail is hidden
- **WHEN** mail from a pending sender arrives
- **THEN** the inbox does not list it and the Screener lists the sender

### Requirement: Screener view
The sidebar SHALL show "Screener" with the number of pending senders while the Screener is on. It
SHALL list each pending sender with name, address, message count, up to three subjects, the AI
suggestion, Allow with a choice of Imbox, The Feed or Paper Trail, and Deny. Allow SHALL preselect
the destination from the suggestion: person to the Imbox, newsletter to The Feed, receipt and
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

### Requirement: AI suggestions
The user SHALL be able to ask the selected assistant to suggest a category for pending senders
without one: person, newsletter, receipt/transactional, notification or cold outreach, each with a
reason of one line. Suggestions SHALL NOT change decisions. Once suggestions exist, batch actions
SHALL allow all people to the Imbox, allow all newsletters to The Feed, allow all receipts and
notifications to Paper Trail, or deny all cold outreach.

#### Scenario: Suggest
- **WHEN** the user clicks Suggest and the assistant answers
  `[{"address":"news@example.org","category":"newsletter","reason":"Weekly digest"}]`
- **THEN** the sender shows "Newsletter" with "Weekly digest" and is still pending

#### Scenario: Batch
- **WHEN** two pending senders are suggested as people and the user clicks "Allow all people"
- **THEN** both are allowed and their mail is in the Imbox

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
