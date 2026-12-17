## Context

`MailStore.searchMessages` serves the assistant with a `LIKE` query over stored mail. The web client
lists mail through `messages.list` with a `MessageListScope`; `MessageList` and `useMessageActions`
(next, previous, archive and open the neighbour) both work on the selected scope.

`syncMailbox` and `loadOlder` take the lowest and highest stored UID of a folder as its loaded range.
One old message stored by a search would make `loadOlder` skip everything in between, and would keep
a folder that was never opened from ever loading its newest 500 messages.

## Goals / Non-Goals

**Goals:** one list, one set of actions and one matching rule for stored mail; a search never changes
anything but its own results.

**Non-Goals:** a full-text index, and making mail servers match words the same way.

## Decisions

### Search is a message list scope

`{ _tag: "search", query, accountId, mailboxId, unread, attachments }`. `messages.list` returns the
results and `messages.loadOlder` runs the server search, so rows, paging, shortcuts and reader actions
work unchanged. A separate RPC and result list would need its own copy of all of these.
`MessageListResult` gets an optional `search` with the server search's state (`none`, `running`,
`done`), whether there is more, and the failed accounts.

All search scopes share one reactivity key, `messages:search`, invalidated with the other message
lists. `messageListAtom` splits its key on `|`, which a search text can contain; it has to split on
the last one. A `SearchChanged` mail event invalidates only that key when a server search starts,
adds mail or ends.

`messages.loadOlder` on a search tries the failed accounts again when there are any, otherwise
fetches the next step when folders hold more, otherwise starts the search anew. Enter, "Search the
mail server", "Find more" and "Try again" all call it, so the view shows "Find more" only when no
account failed. `messages.markAllRead` does nothing on a search.

The client keeps the typed text in the field and puts it in the scope 250 ms after the last key.
Opening search remembers the scope, view and message the user came from; closing it returns there,
or to all inboxes when that folder is gone. The Screener, Screened out and Waiting change only the
view, so a search scope can stay selected behind them; closing a search opened from there returns
to that view with all inboxes as the scope. The down arrow in the field remembers the text it was
pressed for and opens the first result once the list for that text is no longer loading, because
the list of the render before the text was put in the scope still holds the previous results. The search filters, `/` and Escape live in
`SearchBar.tsx`, `useSearch` and `useMailShortcuts`; `/` and Escape are handled before the Screener
keys and ignored while typing.

### Keep `LIKE`

The current query took about 100 ms on 20 000 made-up messages with 800 words each (in-memory SQLite,
M-series Mac). FTS5 needs triggers and a backfill, and only matches from the start of a word. SQLite's
`LIKE` ignores case for ASCII only, so a word with other letters is matched as typed, in lower case,
in upper case and capitalized.

### `messages.found` marks mail outside the loaded range

A found message has to be a normal row, because opening, moving and replying take a message id. The
column is 0 for synced mail. Sync clears it when it stores the same UID; a search never sets it on a
row that is already loaded. Rows with `found = 1` are left out of:

| Where | Why |
|---|---|
| `uidBounds`, `inboxWatermarks`, `inboxMessagesAbove` | the loaded range and what counts as new mail |
| `inboxFilter`, the `mailbox` scope | lists, counts, bundles, triage |
| `messagesWithoutBody` | fetching inbox texts ahead |
| `mutedInboxMessages` | a search must not archive mail |
| `undecidedInboxMessages`, `grandfather` in `SenderStore` | a search must not decide on senders |
| `listSenders`, `knownSenders`, `mailStats` in `SenderStore` | the Screener's samples and the sender list |

The same rule applies, without a test of its own, to what the user wrote and answered
(`sentRecipients`, `sentMessageIds`, `markNewInboxes`, `markRepliedFollowUps`,
`removeRepliedInSent`), the Screener's counts and hidden mail (`summary`, `hiddenUnreadByInbox`,
`deniedInboxMessages`, `screenedOutMessagesOf`) and sender suggestions (`unsuggested`,
`suggestionInputs`, `destinationCandidates`).

Found rows stay in Snoozed, in Reply Later (`targets`, `members`, `extendHeaders`), in the muted and
watched conversation lists, and in the assistant's `search_messages`, which keeps listing every copy
and Trash and Junk as before. A search stores every message it adds with `found = 1`, also when its
UID lies inside the loaded range: such a UID is a gap that loading a folder back to a date left, and
sync never fills it.

Alternative: load the folder back to the oldest match. That could mean tens of thousands of headers
for one result.

A folder that was never synced has no stored UIDVALIDITY, so the search stores it, and discards the
folder's messages when it differs, as a sync does. Until the next search, reading or changing a
found message of such a folder fails with the existing "folder changed" error, because every IMAP
command checks the stored UIDVALIDITY.

A folder that sync loads (`synced = 1`) is left to sync: the search never stores or clears its
UIDVALIDITY. When the server's differs, the search skips that folder, starts a sync of the account
and reports the folder as failed with the "folder changed" message. When none is stored yet because
the first sync has not finished, it searches with the server's value without storing it. Storing it
or clearing the inbox would make `MailAutomation` and `Notifier` reset their new-mail watermark to an
inbox without loaded mail, and the next sync's 500 messages would all count as new.

### What the server search does

`MailConnection.search(path, words, unread)` returns matching UIDs, and
`MailConnection.fetchHeaders(path, uids, uidValidity)` fetches the headers of given UIDs. imapflow compiles
`{ text: ["a", "b"] }` to `TEXT a b`, which is not valid IMAP, so the adapter searches per word and
keeps the UIDs found for all. A refused search returns `false`, which becomes an error instead of "no
results".

- Folders: the selected one, or all but Trash, Junk and Flagged. An account with an `all` folder
  (Gmail) only searches its inbox and that folder.
- Per folder: the newest 100 matches that are not in this search's results yet. Headers are fetched
  for matches that are not loaded, and for found rows that the server or Kinglet matches so their
  flags are fresh; found rows that match only locally and that the server no longer has are deleted.
- The UIDs left for "Find more" are kept with the folder's UIDVALIDITY. Each step reads the folder's
  state first; when the UIDVALIDITY differs, the folder is searched anew instead of fetching UIDs
  that now belong to other messages.
- A folder that fails with a protocol error, or that changed on the server, is reported with its
  name and reason, and the account's other folders are still searched, as sync does with folders
  other than the inbox. A failed connection or login, or the time limit, stops the account. "Try
  again" searches the folders that failed or were not reached.
- "Attachments" has no IMAP equivalent and is applied to the stored rows. Fewer than 100 results can
  so be added per step.
- `MailSearch` remembers the found ids of the last 20 searches in memory, because the server can match
  text that Kinglet has not stored. After a restart the user presses Enter again. A search is
  remembered by its words, place and "Unread"; "Attachments" only filters stored rows, so it is not
  part of the key. A new search for the same key starts with no found ids.
- One row per message is chosen per stored copy, so a copy whose text was never fetched only
  matches on its headers.

### A connection of its own

IMAP runs one command at a time, and searching the text of a large folder can take long. The search
opens its own connection per account through `MailSync.withTarget` and closes it when done, instead
of using the one that opens and syncs mail.

One server search runs at a time (a `FiberHandle`): starting another interrupts the one that runs,
which keeps what it found and reports its unfinished accounts as "Stopped for a newer search", so
"Try again" continues where it stopped. The IMAP adapter closes an interrupted connection without
waiting for the answer to LOGOUT, so a search that reaches the 60 second limit, or is stopped, frees
its connection at once.

## Risks / Trade-offs

- [A server matches whole words only, such as Gmail] → "invoi" finds less on the server than in
  Kinglet; the local results stay listed.
- [A new query on `messages` forgets `found`] → `inboxFilter` covers the inbox queries, and a store
  test checks every row of the table above.
- [A provider limits the number of connections] → one extra per account, only during a search.
- [A found message is snoozed and wakes up] → it is unread on the server, but only listed in the inbox
  once that is loaded far enough back. Today an old message also returns at its own date.

## Migration Plan

One column, `messages.found INTEGER NOT NULL DEFAULT 0`. Existing rows are synced mail, so 0 is right.

`add-mail-rules` loads folders back to a date and `add-waiting-tools` waits for a folder's first sync.
Both use the loaded range and work in either order with this change. Loading back to a date clears
`found` on the UIDs it loads and leaves found mail dated before that date found.
