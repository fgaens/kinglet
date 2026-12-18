## ADDED Requirements

### Requirement: Message context menu
Every message row in a message list, in search results and in Paper Trail, and every card in The
Feed, SHALL open a context menu on a right-click, and on the ContextMenu key or Shift+F10 while the
row has focus. The menu SHALL act on that message: Mute, reply notifications and Reply later apply
to its conversation, and the sender items to its sender, as they do from the toolbar. Opening the
menu or choosing an item SHALL NOT select or open the message and SHALL NOT mark it read. Only Mark
read, Show in folder and Mute change that: Mark read and Show in folder by their nature, and Mute
because muting may mark the conversation's inbox messages read and archive them.

The menu SHALL stay bound to the message it was opened on, also when the list re-renders or
reorders while it is open. When that message leaves the list, the menu SHALL close. After an action
that succeeds and takes the selected message out of the shown view, and when the user did not
select another message meanwhile, the next message that stays SHALL be selected, else the previous
one, else none; otherwise the selection SHALL stay. Removing a conversation from Reply later in the
Reply later view counts as taking it out of the view.

Opening the menu with the keyboard SHALL focus its first enabled item; Escape SHALL close a
submenu first, then the menu, and return the focus to the row. A click outside SHALL close it. The
arrow keys SHALL move through items and submenus. Mail shortcuts SHALL NOT fire while the menu is
open.

The menu SHALL offer, in groups and in this order:
- Reply, Reply all, Forward, Draft reply with AI
- Mark read or Mark unread, Flag or Unflag
- Archive, Snooze (submenu with the snooze choices), Add to or Remove from Reply later, Mute or
  Unmute conversation, Notify me about replies or Stop reply notifications
- Move to folder (submenu), Mark as junk
- Move sender to (submenu with Inbox, The Feed, Paper Trail), Notifications from sender (submenu),
  Search for sender, Copy sender address
- Delete

An item that has a shortcut SHALL show it. An item that fails SHALL show the error as a notice and
leave the message as it was. The sender items SHALL be hidden when the message has no sender
address.

#### Scenario: Archive without opening
- **WHEN** message A is open, the user right-clicks unread message B in the Inbox and picks Archive
- **THEN** B is archived, B is still unread in the Archive folder, and A stays open

#### Scenario: Mark unread from the menu
- **WHEN** the user right-clicks a read message and picks Mark unread
- **THEN** the message shows as unread and stays unread, also on the server

#### Scenario: Archive the open message
- **WHEN** the user right-clicks the open message and picks Archive
- **THEN** it is archived and the next message in the list is selected

#### Scenario: Moving a sender takes the open message
- **WHEN** message A from `news@example.org` is open in the Inbox, the user right-clicks message B
  from the same sender and moves the sender to The Feed
- **THEN** both leave the Inbox and the next Inbox message from another sender is selected

#### Scenario: Selection changed meanwhile
- **WHEN** the user archives the open message from the menu and opens another message before the
  archive finishes
- **THEN** the message the user opened stays open

#### Scenario: Reply without reading
- **WHEN** the user right-clicks an unread message that was never opened and picks Reply, Reply all
  or Forward
- **THEN** the composer opens with that reply or forward and the message is still unread, also on
  the server

#### Scenario: From the keyboard
- **WHEN** a message row has focus and the user presses Shift+F10, then the down arrow and Enter
- **THEN** the menu opens on that row with Reply focused, and Reply all runs

#### Scenario: Escape returns to the row
- **WHEN** the user opens the menu with the ContextMenu key and presses Escape
- **THEN** the menu closes and the row has focus

#### Scenario: Shortcuts wait for the menu
- **WHEN** the menu is open and the user presses `e`
- **THEN** no message is archived

#### Scenario: Message leaves while the menu is open
- **WHEN** the menu is open on a message and a sync moves that message out of the list
- **THEN** the menu closes and no item runs

#### Scenario: Copy sender address
- **WHEN** the user picks Copy sender address on a message from "Jane Doe <jane@example.com>"
- **THEN** `jane@example.com` is on the clipboard and "Copied jane@example.com" is shown

#### Scenario: Search for sender
- **WHEN** the user picks Search for sender on a message from `jane@example.com`
- **THEN** the search view opens on All mail without filters and with `jane@example.com` in the
  field, replacing any text that was there, and lists the mail that mentions that address

#### Scenario: Search for sender while typing
- **WHEN** the user typed "invo" in the search field and, before it is searched, picks Search for
  sender on a result from `jane@example.com`
- **THEN** the field shows `jane@example.com`, "invo" is never searched and no result is opened

#### Scenario: Search for sender from search
- **WHEN** the user came to search from The Feed and picks Search for sender on a result
- **THEN** the search shows that address, and Escape still returns to The Feed

### Requirement: Draft reply with AI from the menu
Draft reply with AI SHALL add the message's conversation to Reply later when it is not in the pile
and SHALL then request an AI draft for its entry with the default agent, for the reply target that
Reply later chooses. It SHALL NOT mark any message read. When adding succeeds and the draft request
fails, the entry SHALL stay and the error SHALL be shown. The item's state SHALL follow this order:
when the entry has a ready draft, the item SHALL read "Open AI draft" and open the composer for a
reply to the entry's target with the draft above the quoted original, without marking any message
read, and with the notice "This draft was written before the newest message" when it is older than
the target; otherwise, when the entry has a pending draft, the item SHALL read "Drafting…" and be
disabled; otherwise, when no agent is signed in, the item SHALL be disabled and say so.

#### Scenario: Draft from the inbox
- **WHEN** the user picks Draft reply with AI on an unread inbox message that is not in Reply later
- **THEN** its conversation is in Reply later with a `pending` draft, and the message is still
  unread

#### Scenario: Open a ready draft
- **WHEN** the entry has the ready draft "Thanks, Friday works." and the user picks Open AI draft
- **THEN** the composer opens as a reply to the entry's target, starting with "Thanks, Friday
  works." followed by the quoted original, and no message is marked read

#### Scenario: Open an older draft
- **WHEN** the ready draft was written before a newer message arrived in the conversation and the
  user picks Open AI draft
- **THEN** the composer replies to the newer message with the draft, and "This draft was written
  before the newest message" is shown

#### Scenario: Drafting
- **WHEN** the entry's draft is `pending` and no agent is signed in
- **THEN** the item reads "Drafting…" and is disabled

#### Scenario: Draft request fails
- **WHEN** the conversation was added and the draft request fails
- **THEN** the conversation stays in Reply later and the error is shown

#### Scenario: No agent
- **WHEN** no agent is signed in and the conversation has no ready draft
- **THEN** Draft reply with AI is disabled and says an agent must be signed in

### Requirement: Context menu items per message
The items SHALL follow the message, wherever it is listed:
- A snoozed message SHALL offer Unsnooze instead of Snooze, which wakes it up at once.
- A message whose Reply later entry has a ready or failed draft SHALL also offer Discard AI draft.
- A message in a Trash folder SHALL offer Delete permanently instead of Delete, which asks for
  confirmation of that message before it is expunged. Delete SHALL be disabled while the folder of
  the message is not known.
- A message in a Junk folder SHALL offer Not junk instead of Mark as junk.
- A message in the folder that Archive moves to (the account's archive folder, or its "all mail"
  folder when it has no archive folder) SHALL NOT offer Archive.
- In search results, the menu SHALL also offer Show in folder.

#### Scenario: Unsnooze
- **WHEN** the user right-clicks a message in Snoozed and picks Unsnooze
- **THEN** the message is back in its folder and leaves the Snoozed list

#### Scenario: Trash from search
- **WHEN** a search in the Trash lists "Invoice 42" and the user opens its menu
- **THEN** the menu offers Delete permanently

#### Scenario: Delete permanently
- **WHEN** the user picks Delete permanently on a message in the Trash and confirms
- **THEN** that message is expunged on the server

#### Scenario: Cancel permanent delete
- **WHEN** the user picks Delete permanently and cancels the confirmation
- **THEN** the message stays in the Trash

#### Scenario: Show in folder
- **WHEN** a search result is in "Receipts" and the user picks Show in folder
- **THEN** the "Receipts" folder is shown and synced as when it is picked in the sidebar, with that
  message open in the reader, also when the message is not among the folder's loaded messages, and
  at phone width the reader is shown

### Requirement: Move to a folder
The client SHALL let the user move a message to another folder of the message's account, listed
with role folders first. The list SHALL leave out the folder the message is in and the account's
"all mail" and "flagged" folders. Folders with the same name SHALL show their path.

#### Scenario: Move to a folder
- **WHEN** the user picks Move to folder > Receipts on an inbox message
- **THEN** the message leaves the Inbox and is in "Receipts" on the server

#### Scenario: Only the message's account
- **WHEN** the user has an iCloud and a Gmail account and opens Move to folder on an iCloud message
- **THEN** only iCloud folders are listed

#### Scenario: Gmail
- **WHEN** the user opens Move to folder on a Gmail inbox message
- **THEN** "All Mail" and "Starred" are not listed

### Requirement: Junk
The client SHALL let the user move a message to its account's junk folder, and from a junk folder
back to its account's inbox. When the account has no junk folder, the action SHALL fail with "This
account has no junk folder" and the message SHALL stay.

#### Scenario: Mark as junk
- **WHEN** the user picks Mark as junk on an inbox message
- **THEN** it leaves the Inbox and is in the account's Junk folder on the server

#### Scenario: Not junk
- **WHEN** the user picks Not junk on a message in the Junk folder
- **THEN** it is in the account's Inbox

#### Scenario: No junk folder
- **WHEN** the account has no `\Junk` folder and the user picks Mark as junk
- **THEN** "This account has no junk folder" is shown and the message stays
