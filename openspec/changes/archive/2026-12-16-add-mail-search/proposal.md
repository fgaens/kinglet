## Why

Only the assistant can search mail. The user has to scroll a folder or ask the assistant to find a
message, and neither finds mail that Kinglet has not loaded: a folder holds its newest 500 messages,
and only the inbox and opened folders are loaded at all.

## What Changes

- **A search view**, opened from a "Search mail" field at the top of the sidebar or with `/`.
  Results appear while typing, newest first, and work like any message list.
- **Filters**: where to search (all mail, one account or the folder the user came from), unread only
  and with attachments only.
- **Enter also searches the mail server**, so mail that was never loaded is found too.
- Searching also matches Cc, and ignores case in accented letters. Both also apply to the
  assistant's `search_messages`, which shares the query.

## Capabilities

### New Capabilities

- `mail-search`: the search view, what matches, the filters and searching on the mail server.

### Modified Capabilities

- `mail-sync`: messages stored by a search do not count as loaded folder mail.

## Non-goals

- Operators such as `from:` or `before:`, and saved or recent searches.
- Searching inside attachments or by attachment name.
- Finding "café" with "cafe" in mail on this device.
- Letting `search_messages` search the mail server.
- Highlighting the words in results or in the reader.

## Impact

- `packages/contracts`: a `search` scope in `MessageListScope`, the state of the server search in
  `MessageListResult` and a `SearchChanged` mail event. No new RPC.
- `apps/server`: `mail/MailSearch.ts` (new), `mail/MailStore.ts`, `mail/SenderStore.ts`,
  `mail/ReplyLaterStore.ts`, `mail/MailProvider.ts`, `mail/imap/ImapAdapter.ts`, `mail/MailSync.ts`,
  `mail/MailDestinations.ts`, `mail/MailLayer.ts`, `rpc/handlers.ts`; a migration adding
  `messages.found`.
- `apps/web`: `components/mail/SearchBar.tsx`, `hooks/useSearch.ts` and `lib/search.ts` (new),
  `MessageList.tsx`, `Sidebar.tsx`, `App.tsx`, `state/mail.ts`, `hooks/useMailShortcuts.ts`,
  `lib/accounts.ts`.
