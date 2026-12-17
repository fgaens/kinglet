# mail-search Specification

## Purpose
Lets the user search their mail from the sidebar: what matches in the mail stored in Kinglet, where
and with which filters to search, how results behave, and searching the mail server for mail that
was never loaded.

## Requirements

### Requirement: Search view
The sidebar SHALL show a "Search mail" field above the folders. Activating it, or pressing `/` when
not typing, SHALL open the search view in the message list pane with the cursor in its search field.
Escape or the close button SHALL return to the view and message the user came from; when the user
went from search to another view, such as the Screener, and opened search again, that view is where
they came from. Without a search text the view SHALL show a hint and no messages.

#### Scenario: Open and close
- **WHEN** the user reads a message in The Feed, presses `/` and then Escape
- **THEN** the search view opens with the cursor in the field, and The Feed is shown again after
  Escape

#### Scenario: Back to the Screener
- **WHEN** the user searches, opens the Screener, presses `/` and then Escape
- **THEN** the Screener is shown again

#### Scenario: Slash while typing
- **WHEN** the user types `/` in a reply
- **THEN** the character is typed and search does not open

#### Scenario: Phone width
- **WHEN** the window is 390px wide and the user activates "Search mail" in the sidebar
- **THEN** the search view fills the window, and opening a result shows the reader

### Requirement: Results while typing
The search view SHALL list matching mail that is stored in Kinglet, newest first, and update shortly
after the user stops typing. A message SHALL match when every word of the search text appears in its
subject, sender, recipients (To and Cc) or text, in any order, as part of a longer word too and
regardless of case. Text of a message that was never fetched SHALL NOT match until the mail server
is searched.

#### Scenario: Several words
- **WHEN** the user types "jane invoice"
- **THEN** a message from Jane Doe with subject "Invoice 42" is listed, and one from Jane Doe without
  "invoice" anywhere is not

#### Scenario: Copied recipient
- **WHEN** the user types "sam@example.net" and that address is only in the Cc of a message
- **THEN** the message is listed

#### Scenario: Accented capitals
- **WHEN** the user types "café" and a subject is "CAFÉ MENU"
- **THEN** the message is listed

#### Scenario: Special characters
- **WHEN** the user types "100%" or "a|b"
- **THEN** only messages with that literal text are listed

### Requirement: Where to search
The search view SHALL offer "All mail", each account when there are several, and the folder the user
came from when there is one, and SHALL start with "All mail". All mail and an account SHALL leave out
Trash and Junk, which are only searched when the user came from that folder and selects it. Snoozed
mail and mail from senders the Screener holds back SHALL be found too.

#### Scenario: One folder
- **WHEN** the user opens search from the folder "Receipts" and selects "Receipts"
- **THEN** only messages in that folder are listed

#### Scenario: Deleted mail
- **WHEN** "Invoice 42" is in Trash and the user searches "invoice" in all mail
- **THEN** it is not listed

#### Scenario: First-time sender
- **WHEN** a sender waiting in the Screener sent "Your login code" and the user searches "login code"
- **THEN** the message is listed and the sender still waits in the Screener

### Requirement: Filters
The search view SHALL offer "Unread" and "Attachments", which each limit the results and can be
combined. They SHALL also apply to mail found on the mail server.

#### Scenario: Attachments
- **WHEN** the user searches "invoice" and turns "Attachments" on
- **THEN** only matching messages with an attachment are listed

### Requirement: Acting on results
Results SHALL look and behave like the rows of a message list, with the account color when there are
several accounts, and SHALL also show the folder each message is in. Every reader action and shortcut
SHALL work on them, and the list SHALL update after a change. The down arrow in the search field
SHALL open the first result for the text in the field, also when it was typed just before and its
results are still loading, and move the focus out of the field.

#### Scenario: Archive a result
- **WHEN** the user opens an inbox result and presses `e`
- **THEN** it is archived and the next result is opened

#### Scenario: From the keyboard
- **WHEN** the user presses `/`, types "invoice", and presses the down arrow and then `j`
- **THEN** the second result is open

#### Scenario: Down arrow right after typing
- **WHEN** the results for "lunch" are listed and the user types "invoice" and at once presses the
  down arrow
- **THEN** the first result for "invoice" opens once it is listed, not the one for "lunch"

### Requirement: One row per message
A message that is stored in several folders of one account SHALL be listed once: the inbox copy when
there is one, otherwise the copy in a regular folder, and the copy in an "all mail" or "flagged"
folder only when there is no other.

#### Scenario: Gmail labels
- **WHEN** a Gmail message is in the inbox and in "All Mail"
- **THEN** it is listed once, as a message in the inbox

### Requirement: Search on the mail server
Pressing Enter in the search field, or "Search the mail server" below the results, SHALL search the
selected place on the mail server as well when the search text has at least 2 characters. Found
messages SHALL join the results by date as each folder finishes, at most the 100 newest new matches
per folder, and the view SHALL show that the search is running and, once done, that the server was
searched. When folders hold more matches, "Find more" SHALL fetch the next 100. Typing alone SHALL
NOT contact the mail server. The server decides how it matches words, so a found message SHALL stay
listed even when the words are not visible in it. One server search SHALL run at a time: starting
another SHALL stop the one that runs, whose results so far stay listed for its text.

#### Scenario: Old mail
- **WHEN** "Rental agreement" is message 3 000 of the archive, the user never opened the archive and
  presses Enter on "rental"
- **THEN** it is added to the results and can be opened, answered and moved

#### Scenario: Changed text
- **WHEN** the user changes the search text after a server search
- **THEN** the results show the mail in Kinglet for the new text and the server is not contacted until
  Enter is pressed again

#### Scenario: Another search while one runs
- **WHEN** the server search for "rental" still runs and the user presses Enter on "invoice"
- **THEN** the search for "rental" stops and keeps what it found, it offers to try again, and the
  search for "invoice" runs

#### Scenario: Nothing found
- **WHEN** nothing in Kinglet matches and the server was not searched yet
- **THEN** the view says that nothing was found in the mail in Kinglet and offers to search the mail
  server

### Requirement: Failing server search
When searching an account fails or takes longer than 60 seconds, the results found so far and those
of other accounts SHALL stay, and the view SHALL name the account with the reason and offer to try
again. When one folder fails, the other folders of the account SHALL still be searched and the
reason SHALL name that folder. Trying again SHALL search what failed or was not reached. A search
SHALL NOT delay opening mail or receiving new mail.

#### Scenario: One account is unreachable
- **WHEN** the user searches two accounts and the server of `jane@example.com` cannot be reached
- **THEN** the results of the other account are listed with a line saying that `jane@example.com`
  could not be searched

#### Scenario: One folder fails
- **WHEN** the mail server of `jane@example.com` refuses to search "Sent"
- **THEN** the results of the other folders of that account are listed with a line naming "Sent"
  and the reason, and "Try again" searches "Sent" again
