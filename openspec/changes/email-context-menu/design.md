## Context

`useMessageActions` computes `current` (the selected message, or the opened one) and every action
closes over it: `archive`, `trash`, `snooze`, `toggleRead`, `moveSender`, ... `removeFromView`
captures the neighbour of `current` before the action and selects it afterwards. `reply` reads
`registry.get(messageDetailAtom(selectedId))`; on a cache miss that call starts the reader query,
which marks the message read.

`messages.get` calls `MailSync.getDetail(messageId)`, which marks an unread message seen.
`getDetail` already takes `{ markSeen: false }`; triage and reply drafts use it on the server.
`MailActions.delete` expunges a message that is in a Trash folder.

The existing menus (`SnoozeMenu`, `NotifyMenu`, `MoveSenderMenu`) are hand-made `role="menu"`
popovers on toolbar buttons. `@base-ui/react` 1.9.0 is a dependency and ships `ContextMenu` with
submenus. Its trigger opens on `contextmenu` and long press at the event's coordinates and has no
keyboard handling of its own. `isTypingTarget` already ignores keys pressed inside a `role="menu"`.

## Goals / Non-Goals

**Goals:**
- One set of message actions, used by the toolbar, the shortcuts and the menu, that can act on any
  message, so the menu adds no second copy of the archive, snooze or reply logic.
- The rows stay cheap: a closed menu costs no atom subscriptions.

**Non-Goals:**
- Moving the toolbar's Snooze, Move sender and Notify menus to Base UI. Their item lists are shared
  with the context menu; their popovers stay as they are.
- Changing how the toolbar picks the next message in Paper Trail, whose bundles are ordered
  differently from the list the actions walk. The menu behaves there as the toolbar does today.

## Decisions

### Actions take their target

`useMessageActions` becomes `useMessageActionsFor(target: MessageSummary | null)`, and
`useMessageActions()` stays as `useMessageActionsFor(current)` for the toolbar and the shortcuts.
Everything that read `current` reads `target`.

`removeFromView(run, leaves)` keeps today's snapshot: before the action it records the selected id
and the visible list, and each action passes a `leaves` predicate for what it takes out of the
view (the target; all mail of a sender for Move sender; the conversation for Mute). On success it
does not wait for the list to refresh, since lists are invalidated by a separate event stream: when
the selection is still the recorded id and `leaves` holds for it, it selects the first message
after it in the snapshot for which `leaves` is false, else the last one before it, else none. When
the selection changed meanwhile, or `leaves` is false for it, the selection stays. Removing a Reply
later entry in the Reply later view goes through the same function instead of its own neighbour
code. The toolbar gets the same rule, which fixes the same race there.

*Alternative:* wait for a fresh list result and check whether the selection disappeared. Rejected:
it couples selection to the event stream's timing, and a message outside the loaded page would
look gone.

*Alternative:* a "context target" atom that overrides `current` while the menu is open. Rejected:
the toolbar and the reader would show the clicked message's state, and an action that finishes
after the menu closed would act on whatever is selected by then.

### The menu mounts its actions only while open

`MessageContextMenu` wraps a row as `ContextMenu.Trigger` and holds the row's `MessageSummary`, so
the menu cannot move to another message when the list reorders. The items live in a child
component rendered inside `ContextMenu.Popup`, which Base UI mounts only while open, and that
component calls `useMessageActionsFor(message)`. A list of 500 rows thus subscribes to nothing
extra. When the row unmounts because its message left the list, the menu unmounts with it.

The permanent delete confirmation and the clipboard notice outlive the popup, so the menu hands
them to one `MessageMenuHost` next to the list, through an atom holding the pending confirmation
with its message id.

*Alternative:* hand-made `role="menu"` like `SnoozeMenu`. Rejected: submenus, arrow-key
navigation, focus return, positioning at the pointer and collision handling would all be new code
that Base UI already has. Electron's native `Menu.popup` was rejected because the browser build
needs the same menu.

### Keyboard opening

The row handles `keydown` for the ContextMenu key and Shift+F10 itself: it prevents the default
and dispatches a synthetic `contextmenu` event on the row with coordinates at the row's lower left,
which Base UI treats like a right-click there. Focus then moves to the first enabled item, and
Base UI returns it to the trigger on close. The native `contextmenu` that some platforms still send
for the key is ignored while the menu is already open.

### Reply without marking read

`messages.get` gets an optional `markSeen` (default `true`), passed on to `getDetail`. Reply, Reply
all and Forward from the menu always fetch the detail as a one-off `messages.get` with
`markSeen: false` through the RPC client, never through `messageDetailAtom`. The server serves a
stored body from its own cache, so this costs no mail server round trip for an opened message.
The composer opens when the request finishes; a request that finishes after the user opened
another composer is dropped. The toolbar keeps today's behaviour, since its message is open and
read anyway.

### Draft reply with AI

`useReplyLater.addMessages` returns the new entry ids (the RPC already returns them) instead of a
boolean. The menu adds the message when it has no entry, then calls `replyLater.draft` with the
entry id and `useDefaultProvider()`. A failed draft request after a successful add shows the error
and keeps the entry. Labels come from the entry's draft status in `useReplyLater().entries`.

Open AI draft does not use Focus & Reply, which walks the whole pile and loads its conversations
through the reader query. It fetches the entry's target with `markSeen: false` as above and opens
the composer with `signedText(draft, signature, quoted)`, the same body Focus & Reply builds. When
the draft is `stale` it shows the notice Focus & Reply shows for it. The item's label follows the
order ready, pending, agent availability.

### What the menu shows depends on the message, not on the view

Delete permanently, Not junk and the hidden Archive follow the role of the message's own folder
(`mailboxId` → `Mailbox.role`), so a search result in the Trash gets them too. While the mailboxes
are not loaded the role is unknown and Delete is disabled, because a plain delete of a message in
the Trash would expunge it without confirmation. Unsnooze shows when the message has a snooze,
Discard AI draft when its entry has a ready or failed draft, and Show in folder only in the search
view. Show in folder goes through the sidebar's folder selection, moved to a shared
`useOpenFolder` hook (list view, scope, `mailboxes.open`), then sets the selected id and calls the
list's `onOpenMessage` so phone width shows the reader. The reader loads by id, so the message
opens also when it is outside the folder's loaded page.

Archive is hidden when the message is in the folder Archive moves to: the account's `archive`
role, or its `all` role when it has no archive folder, as `MailStore` resolves it.

### Folders and junk

Move to folder lists `mailboxes` of the message's account in their existing order, leaving out the
message's own folder and the `all` and `flagged` roles, since moving into Gmail's All Mail or
Starred is not a move. Names that occur twice in the account show the folder's `path`. Junk and Not
junk use `MoveTarget` roles `junk` and `inbox`. The server already fails with "This account has no
junk folder".

### Search for sender

The search view keeps the typed text, its debounce timer and the pending first-result request in
`SearchBar`'s local state, set once from the scope. `useSearch` gets `searchFor(query)`: it sets
the origin only when search was not open, as `open` does, sets `{ ...emptySearch(), query }`, and
bumps a `searchResetAtom` counter that `MessageList` uses as the `SearchBar` key. The bar thus
mounts again with the new text, and the unmount clears the old timer and request, so uncommitted
text is never searched.

### Shared item lists

The option lists already come from the contracts (`snoozeOptions`, `SENDER_DESTINATIONS`,
`SENDER_NOTIFY_OPTIONS`). The toolbar menus export what they add on top (`optionTime`,
`destinationIcons`, `notifyOptionHints`), and the context menu renders the same options with Base
UI items from those. A shared component with an item renderer was not needed for that.

### Testable pieces

The menu's items come from a pure `messageMenu(state)` in `lib/messageMenu.ts`, next to
`nextSelection`, `selectionAfter`, `moveFolders` and `archiveRoleFor`. The orchestration of
replying, drafting and copying lives in `lib/menuActions.ts` with its effects passed in.
`MessageMenuContent` renders the items from a `MessageActions` value, and `MessageRow` and
`MessageContextMenu` accept a `menu` component, so tests open the real Base UI menu with fake
actions instead of a server.

## Risks / Trade-offs

- [A right-click that the user meant as "open" now does nothing visible] → the menu itself is the
  feedback, and a left click still opens the message.
- [The clicked row looks unselected while the menu acts on it] → the row gets a highlight while its
  menu is open (Base UI sets `data-popup-open` on the trigger).
- [Reply waits for a request before the composer opens] → the body is usually stored locally, and
  a notice "Loading…" is shown when it takes longer than 300 ms.
- [Mute from the menu marks the conversation read] → this is what muting means today; the item
  keeps its existing behaviour, and the spec names it as an exception.

## Migration Plan

No data changes. `markSeen` is optional, so older clients keep working against the new server.
