import type {
  AccountId,
  IsoDateTime,
  Mailbox,
  MailboxId,
  MessageId,
  MessageSummary,
  ReplyLaterDraft,
  ReplyLaterEntry,
  ReplyLaterId,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageMenuContent } from "../src/components/mail/MessageContextMenu.tsx";
import { MessageRow } from "../src/components/mail/MessageList.tsx";
import { Toolbar } from "../src/components/mail/Reader.tsx";
import { useAtomSet } from "@effect/atom-react";
import { snoozeMenuOpenAtom } from "../src/state/mail.ts";
import { SnoozeMenu } from "../src/components/mail/SnoozeMenu.tsx";
import { shortcutFor } from "../src/hooks/useMailShortcuts.ts";
import type { MessageActions } from "../src/hooks/useMessageActions.ts";
import { SearchBar } from "../src/components/mail/SearchBar.tsx";
import { copyAddress, draftWithAi, openUnlessChanged } from "../src/lib/menuActions.ts";
import { SEARCH_DEBOUNCE_MS, originForSearch } from "../src/lib/search.ts";
import { emptySearch } from "../src/state/mail.ts";
import {
  archiveRoleFor,
  isContextMenuKey,
  messageMenu,
  moveFolders,
  nextSelection,
  selectionAfter,
  type MenuState,
} from "../src/lib/messageMenu.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const at = "2026-12-13T09:00:00.000Z" as IsoDateTime;
const icloud = "acc-1" as AccountId;
const gmail = "acc-2" as AccountId;

const mailbox = (
  id: string,
  accountId: AccountId,
  name: string,
  role: Mailbox["role"],
  path = name,
) =>
  ({
    id: id as MailboxId,
    accountId,
    path,
    name,
    role,
    unread: 0,
    total: 0,
  }) satisfies Mailbox;

const inbox = mailbox("box-1", icloud, "INBOX", "inbox");
const receipts = mailbox("box-2", icloud, "Receipts", "other");
const archive = mailbox("box-3", icloud, "Archive", "archive");
const gmailInbox = mailbox("box-4", gmail, "INBOX", "inbox");
const allMail = mailbox("box-5", gmail, "All Mail", "all", "[Gmail]/All Mail");
const starred = mailbox("box-6", gmail, "Starred", "flagged", "[Gmail]/Starred");
const gmailTrash = mailbox("box-7", gmail, "Trash", "trash", "[Gmail]/Trash");

const message = (id: string, overrides: Partial<MessageSummary> = {}): MessageSummary => ({
  id: id as MessageId,
  accountId: icloud,
  mailboxId: inbox.id,
  subject: `Subject ${id}`,
  from: [{ name: "Jane Doe", address: "jane@example.com" }],
  to: [{ name: "", address: "sam@example.net" }],
  cc: [],
  date: at,
  snippet: "",
  flags: { seen: true, flagged: false, answered: false, draft: false },
  hasAttachments: false,
  size: 1024,
  ...overrides,
});

const news = { name: "News", address: "news@example.org" };
const [a, b, c, d] = [
  message("a"),
  message("b", { from: [news] }),
  message("c", { from: [news] }),
  message("d"),
];
const list = [a, b, c, d];

const draft = (status: ReplyLaterDraft["status"], stale = false): ReplyLaterDraft => ({
  status,
  text: "Thanks, Friday works.",
  error: null,
  provider: "claude",
  updatedAt: at,
  stale,
});

const entry = (overrides: Partial<ReplyLaterEntry> = {}): ReplyLaterEntry => ({
  id: "r1" as ReplyLaterId,
  accountId: icloud,
  addedAt: at,
  messageId: a.id,
  subject: a.subject,
  from: a.from,
  date: at,
  snippet: "",
  unread: true,
  messageIds: [a.id],
  snoozedUntil: null,
  draft: null,
  ...overrides,
});

describe("selection after an action", () => {
  const isId = (id: string) => (entry: MessageSummary) => entry.id === id;

  it("keeps the selection when another message leaves", () => {
    expect(nextSelection(list, a, isId("b"))).toBeUndefined();
  });

  it("selects the next message when the selected one leaves", () => {
    expect(nextSelection(list, b, isId("b"))).toBe("c");
  });

  it("skips the other mail of a moved sender", () => {
    expect(nextSelection(list, b, (entry) => entry.from[0]?.address === "news@example.org")).toBe(
      "d",
    );
  });

  it("selects the previous message after the last one, and none when nothing stays", () => {
    expect(nextSelection(list, d, isId("d"))).toBe("c");
    expect(nextSelection([a], a, isId("a"))).toBeNull();
  });

  it("selects the first message that stays when the selection was not listed", () => {
    expect(nextSelection(list, message("x"), isId("x"))).toBe("a");
  });

  it("leaves a selection the user changed before the action finished", () => {
    expect(
      selectionAfter({
        snapshot: list,
        selected: b,
        selectedIdBefore: b.id,
        selectedIdNow: d.id,
        leaves: isId("b"),
      }),
    ).toBeUndefined();
  });

  it("decides from the list as it was, also when the list refreshes late", () => {
    expect(
      selectionAfter({
        snapshot: list,
        selected: b,
        selectedIdBefore: b.id,
        selectedIdNow: b.id,
        leaves: isId("b"),
      }),
    ).toBe("c");
  });
});

describe("opening the composer from the menu", () => {
  it("opens with the loaded message", async () => {
    const open = vi.fn();
    expect(
      await openUnlessChanged(
        async () => "detail",
        () => false,
        open,
      ),
    ).toBe(true);
    expect(open).toHaveBeenCalledWith("detail");
  });

  it("drops a result that arrives after another composer opened", async () => {
    const open = vi.fn();
    expect(
      await openUnlessChanged(
        async () => "detail",
        () => true,
        open,
      ),
    ).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("opens nothing when loading failed", async () => {
    const open = vi.fn();
    expect(
      await openUnlessChanged(
        async () => null,
        () => false,
        open,
      ),
    ).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});

describe("Draft reply with AI", () => {
  const deps = (overrides: Partial<Parameters<typeof draftWithAi>[0]> = {}) => ({
    entry: null,
    provider: "claude" as const,
    add: vi.fn(async () => ["r9" as ReplyLaterId]),
    draft: vi.fn(async () => null),
    openDraft: vi.fn(async () => true),
    notify: vi.fn(),
    ...overrides,
  });

  it("adds a message outside the pile and drafts its new entry", async () => {
    const input = deps();
    await draftWithAi(input);
    expect(input.add).toHaveBeenCalled();
    expect(input.draft).toHaveBeenCalledWith("r9", "claude");
  });

  it("drafts an entry that is already in the pile without adding it again", async () => {
    const input = deps({ entry: entry({ draft: draft("failed") }) });
    await draftWithAi(input);
    expect(input.add).not.toHaveBeenCalled();
    expect(input.draft).toHaveBeenCalledWith("r1", "claude");
  });

  it("keeps the entry and shows the error when the draft request fails", async () => {
    const input = deps({ draft: vi.fn(async () => "The agent is busy") });
    await draftWithAi(input);
    expect(input.add).toHaveBeenCalled();
    expect(input.notify).toHaveBeenCalledWith("The agent is busy");
  });

  it("opens a ready draft, also without a signed-in agent", async () => {
    const ready = entry({ draft: draft("ready") });
    const input = deps({ entry: ready, provider: null });
    await draftWithAi(input);
    expect(input.openDraft).toHaveBeenCalledWith(ready);
    expect(input.draft).not.toHaveBeenCalled();
  });

  it("does nothing while drafting or without an agent", async () => {
    const pending = deps({ entry: entry({ draft: draft("pending") }) });
    await draftWithAi(pending);
    const signedOut = deps({ provider: null });
    await draftWithAi(signedOut);
    for (const input of [pending, signedOut]) {
      expect(input.add).not.toHaveBeenCalled();
      expect(input.draft).not.toHaveBeenCalled();
    }
  });
});

describe("folders", () => {
  it("lists the other folders of the message's account only", () => {
    expect(moveFolders([inbox, receipts, archive, gmailInbox], a)).toEqual([
      { id: receipts.id, label: "Receipts" },
      { id: archive.id, label: "Archive" },
    ]);
  });

  it("leaves out All Mail and Starred", () => {
    const gmailMessage = message("g", { accountId: gmail, mailboxId: gmailInbox.id });
    expect(moveFolders([gmailInbox, allMail, starred, gmailTrash], gmailMessage)).toEqual([
      { id: gmailTrash.id, label: "Trash" },
    ]);
  });

  it("shows the path of folders with the same name", () => {
    const work = mailbox("box-8", icloud, "Receipts", "other", "Work/Receipts");
    expect(moveFolders([inbox, receipts, work], a).map((folder) => folder.label)).toEqual([
      "Receipts",
      "Work/Receipts",
    ]);
  });

  it("finds where Archive moves to", () => {
    expect(archiveRoleFor([inbox, archive], icloud)).toBe("archive");
    expect(archiveRoleFor([gmailInbox, allMail], gmail)).toBe("all");
    expect(archiveRoleFor([inbox], icloud)).toBeNull();
  });
});

const state = (overrides: Partial<MenuState> = {}): MenuState => ({
  message: a,
  folderRole: "inbox",
  archiveRole: "archive",
  hasFolders: true,
  snoozed: false,
  inReplyLater: false,
  draft: null,
  agentAvailable: true,
  muted: false,
  watched: false,
  inSearch: false,
  ...overrides,
});

const ids = (input: MenuState) => messageMenu(input).map((group) => group.map((item) => item.id));
const item = (input: MenuState, id: string) =>
  messageMenu(input)
    .flat()
    .find((entry) => entry.id === id);

describe("menu items", () => {
  it("lists the groups in order", () => {
    expect(ids(state())).toEqual([
      ["reply", "replyAll", "forward", "draftAi"],
      ["toggleRead", "toggleFlag"],
      ["archive", "snooze", "replyLater", "mute", "watch"],
      ["moveToFolder", "junk"],
      ["moveSender", "senderNotify", "searchSender", "copySender"],
      ["delete"],
    ]);
    expect(item(state(), "archive")?.shortcut).toBe("e");
  });

  it("follows the message's flags and conversation state", () => {
    const unread = message("u", {
      flags: { seen: false, flagged: true, answered: false, draft: false },
    });
    expect(item(state({ message: unread }), "toggleRead")?.label).toBe("Mark read");
    expect(item(state(), "toggleRead")?.label).toBe("Mark unread");
    expect(item(state({ message: unread }), "toggleFlag")?.label).toBe("Unflag");
    expect(item(state({ muted: true }), "mute")?.label).toBe("Unmute conversation");
    expect(item(state({ watched: true }), "watch")?.label).toBe("Stop watching replies");
    expect(item(state({ inReplyLater: true }), "replyLater")?.label).toBe(
      "Remove from Reply later",
    );
  });

  it("hides the sender items without a sender address", () => {
    const anonymous = message("n", { from: [] });
    expect(ids(state({ message: anonymous })).flat()).not.toContain("copySender");
  });

  it("offers Unsnooze for a snoozed message", () => {
    expect(ids(state({ snoozed: true })).flat()).toEqual(expect.arrayContaining(["unsnooze"]));
    expect(ids(state({ snoozed: true })).flat()).not.toContain("snooze");
  });

  it("offers Delete permanently in the Trash, also from search", () => {
    expect(item(state({ folderRole: "trash", inSearch: true }), "delete")?.label).toBe(
      "Delete permanently…",
    );
  });

  it("disables Delete while the folder is unknown", () => {
    expect(item(state({ folderRole: null }), "delete")?.disabled).toBe(true);
    expect(item(state(), "delete")?.disabled).toBeUndefined();
  });

  it("offers Not junk in a Junk folder", () => {
    const flat = ids(state({ folderRole: "junk" })).flat();
    expect(flat).toContain("notJunk");
    expect(flat).not.toContain("junk");
  });

  it("hides Archive where Archive moves to", () => {
    expect(ids(state({ folderRole: "archive" })).flat()).not.toContain("archive");
    expect(ids(state({ folderRole: "all", archiveRole: "all" })).flat()).not.toContain("archive");
    expect(ids(state({ folderRole: "all", archiveRole: "archive" })).flat()).toContain("archive");
  });

  it("offers Show in folder in search results only", () => {
    expect(ids(state({ inSearch: true }))[3]).toEqual(["showInFolder", "moveToFolder", "junk"]);
    expect(ids(state()).flat()).not.toContain("showInFolder");
  });

  it("labels Draft reply with AI by ready, pending, then agent", () => {
    expect(item(state({ draft: draft("ready"), agentAvailable: false }), "draftAi")).toEqual({
      id: "draftAi",
      label: "Open AI draft",
    });
    expect(item(state({ draft: draft("pending"), agentAvailable: false }), "draftAi")).toEqual({
      id: "draftAi",
      label: "Drafting…",
      disabled: true,
    });
    const signedOut = item(state({ agentAvailable: false }), "draftAi");
    expect(signedOut?.disabled).toBe(true);
    expect(signedOut?.hint).toBe("Sign in to an agent to draft replies");
  });

  it("offers no AI drafting without the assistant, but still opens a ready draft", () => {
    expect(ids(state({ assistantAllowed: false, agentAvailable: false }))[0]).toEqual([
      "reply",
      "replyAll",
      "forward",
    ]);
    expect(item(state({ assistantAllowed: false, draft: draft("ready") }), "draftAi")?.label).toBe(
      "Open AI draft",
    );
  });

  it("offers Discard AI draft for a ready or failed draft", () => {
    expect(ids(state({ draft: draft("ready") }))[0]).toContain("discardDraft");
    expect(ids(state({ draft: draft("failed") }))[0]).toContain("discardDraft");
    expect(ids(state({ draft: draft("pending") }))[0]).not.toContain("discardDraft");
  });

  it("recognises the context menu keys", () => {
    expect(isContextMenuKey({ key: "ContextMenu", shiftKey: false })).toBe(true);
    expect(isContextMenuKey({ key: "F10", shiftKey: true })).toBe(true);
    expect(isContextMenuKey({ key: "F10", shiftKey: false })).toBe(false);
  });
});

const fakeActions = (overrides: Partial<MessageActions> = {}) =>
  ({
    current: a,
    snoozedUntil: null,
    snooze: vi.fn(),
    unsnooze: vi.fn(),
    openSnooze: vi.fn(),
    currentDestination: "imbox",
    moveSender: vi.fn(),
    openMoveSender: vi.fn(),
    watched: false,
    toggleWatch: vi.fn(),
    senderNotify: "default",
    setSenderNotify: vi.fn(),
    muted: false,
    toggleMute: vi.fn(),
    inReplyLater: false,
    replyLaterDraft: null,
    openAiDraft: vi.fn(),
    toggleReplyLater: vi.fn(),
    focusReply: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    archive: vi.fn(),
    trash: vi.fn(),
    moveToFolder: vi.fn(),
    markJunk: vi.fn(),
    notJunk: vi.fn(),
    folderRole: "inbox",
    archiveRole: "archive",
    folders: [{ id: receipts.id, label: "Receipts" }],
    toggleFlag: vi.fn(),
    toggleRead: vi.fn(),
    reply: vi.fn(),
    agentAvailable: true,
    draftWithAgent: vi.fn(),
    discardAiDraft: vi.fn(),
    compose: vi.fn(),
    searchSender: vi.fn(),
    copySender: vi.fn(),
    showInFolder: vi.fn(),
    ask: vi.fn(),
    readingAloud: false,
    toggleReadAloud: vi.fn(),
    ...overrides,
  }) satisfies MessageActions;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const render = (element: ReactNode) => act(() => root.render(element));
const flush = () => act(() => vi.runAllTimers());

const menuItems = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')].map((element) =>
    element.textContent?.trim(),
  );

const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((element) =>
    element.textContent?.startsWith(label),
  )!;

const rightClick = (element: Element) =>
  act(() => {
    element.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
  });

const key = (target: Element, init: KeyboardEventInit) =>
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });

const row = (
  actions: MessageActions,
  extra: {
    readonly onOpen?: () => void;
    readonly onDelete?: () => void;
    readonly inSearch?: boolean;
    readonly onShowMessage?: () => void;
  } = {},
  target: MessageSummary = a,
) => (
  <ul>
    <MessageRow
      message={target}
      selected={false}
      accountColor={null}
      triage={undefined}
      snoozedUntil={undefined}
      inSearch={extra.inSearch}
      onShowMessage={extra.onShowMessage}
      onOpen={extra.onOpen ?? vi.fn()}
      menu={(props) => (
        <MessageMenuContent
          actions={actions}
          inSearch={props.inSearch}
          now={new Date(at)}
          onOpenMessage={props.onOpenMessage}
          onDeletePermanently={extra.onDelete ?? vi.fn()}
        />
      )}
    />
  </ul>
);

const rowButton = () => container.querySelector("li > button")!;

describe("message context menu", () => {
  it("opens on a right-click without opening the message", () => {
    const onOpen = vi.fn();
    render(row(fakeActions(), { onOpen }));
    rightClick(rowButton());
    expect(menuItems().slice(0, 4)).toEqual([
      "Replyr",
      "Reply alla",
      "Forwardf",
      "Draft reply with AI",
    ]);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("runs an item on the clicked message", () => {
    const actions = fakeActions();
    render(row(actions));
    rightClick(rowButton());
    act(() => menuItem("Archive").click());
    expect(actions.archive).toHaveBeenCalled();
    act(() => vi.runAllTimers());
  });

  it("asks before deleting permanently in the Trash", () => {
    const actions = fakeActions({ folderRole: "trash" });
    const onDelete = vi.fn();
    render(row(actions, { onDelete }));
    rightClick(rowButton());
    act(() => menuItem("Delete permanently").click());
    expect(onDelete).toHaveBeenCalledWith(a);
    expect(actions.trash).not.toHaveBeenCalled();
  });

  it("shows the message's folder from search and then the reader", () => {
    const actions = fakeActions();
    const onShowMessage = vi.fn();
    render(row(actions, { inSearch: true, onShowMessage }));
    rightClick(rowButton());
    act(() => menuItem("Show in folder").click());
    expect(actions.showInFolder).toHaveBeenCalled();
    expect(onShowMessage).toHaveBeenCalled();
  });

  it("opens with Shift+F10 on the first item and runs Reply all after the down arrow", () => {
    const actions = fakeActions();
    render(row(actions));
    key(rowButton(), { key: "F10", shiftKey: true });
    flush();
    expect(document.activeElement?.textContent).toMatch(/^Reply/);
    key(document.activeElement!, { key: "ArrowDown" });
    flush();
    expect(document.activeElement?.textContent).toMatch(/^Reply all/);
    key(document.activeElement!, { key: "Enter" });
    flush();
    expect(actions.reply).toHaveBeenCalledWith("replyAll");
  });

  it("returns the focus to the row on Escape", async () => {
    render(row(fakeActions()));
    key(rowButton(), { key: "ContextMenu" });
    flush();
    key(document.activeElement!, { key: "Escape" });
    flush();
    await act(async () => {
      await Promise.resolve();
    });
    expect(menuItems()).toEqual([]);
    expect(document.activeElement).toBe(rowButton());
  });

  it("keeps mail shortcuts away while the menu is open", () => {
    const actions = fakeActions();
    render(row(actions));
    key(rowButton(), { key: "ContextMenu" });
    flush();
    const event = {
      key: "e",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      target: document.activeElement,
    };
    expect(shortcutFor(event, actions)).toBeNull();
  });

  it("closes when its message leaves the list", () => {
    render(row(fakeActions()));
    rightClick(rowButton());
    expect(menuItems().length).toBeGreaterThan(0);
    render(<ul />);
    flush();
    expect(menuItems()).toEqual([]);
  });

  it("moves to a folder from the submenu", () => {
    const actions = fakeActions();
    render(row(actions));
    rightClick(rowButton());
    act(() => menuItem("Move to folder").click());
    flush();
    act(() => menuItem("Receipts").click());
    expect(actions.moveToFolder).toHaveBeenCalledWith(receipts.id);
  });
});

describe("toolbar menus", () => {
  it("snoozes from the toolbar", () => {
    const actions = fakeActions();
    function ReaderActions() {
      const setOpen = useAtomSet(snoozeMenuOpenAtom);
      const current = { ...actions, openSnooze: () => setOpen(true) };
      return (
        <>
          <Toolbar actions={current} onAsk={null} />
          <SnoozeMenu actions={current} />
        </>
      );
    }
    render(<ReaderActions />);
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Snooze (b)"]')!.click());
    const tomorrow = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((button) => button.textContent?.includes("Tomorrow"))!;
    act(() => tomorrow.click());
    expect(actions.snooze).toHaveBeenCalledWith(expect.any(Date));
  });

  it("opens sender options from More without exposing a restricted assistant", async () => {
    const actions = fakeActions();
    render(<Toolbar actions={actions} onAsk={null} />);
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(container.querySelector('[aria-label^="Ask assistant"]')).toBeNull();
    const more = container.querySelector<HTMLButtonElement>('[aria-label="More message actions"]')!;
    act(() => more.click());
    const sender = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes("Sender options"),
    )!;
    act(() => sender.click());
    expect(actions.openMoveSender).toHaveBeenCalledOnce();
  });
});

describe("sender items", () => {
  it("copies the sender address and says so", async () => {
    const write = vi.fn(async () => undefined);
    const notify = vi.fn();
    await copyAddress("jane@example.com", write, notify);
    expect(write).toHaveBeenCalledWith("jane@example.com");
    expect(notify).toHaveBeenCalledWith("Copied jane@example.com");
  });

  it("says when copying failed", async () => {
    const notify = vi.fn();
    await copyAddress("jane@example.com", async () => Promise.reject(new Error("denied")), notify);
    expect(notify).toHaveBeenCalledWith("Could not copy the address");
  });

  it("keeps where search was opened from", () => {
    const feed = "feed";
    expect(originForSearch(false, null, feed)).toBe(feed);
    expect(originForSearch(true, feed, "search")).toBe(feed);
  });

  it("replaces typed text that was not searched yet", () => {
    const onChange = vi.fn();
    const bar = (key: number, query: string) => (
      <SearchBar
        key={key}
        scope={{ ...emptySearch(), unread: key === 0, query }}
        places={[]}
        focusRequest={key}
        updating={false}
        onChange={onChange}
        onSearchServer={vi.fn()}
        onFirstResult={() => false}
        onClose={vi.fn()}
        onShowFolders={vi.fn()}
      />
    );
    render(bar(0, ""));
    const input = () => container.querySelector("input")!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input(), "invo");
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    render(bar(1, "jane@example.com"));
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2));
    expect(input().value).toBe("jane@example.com");
    expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({ query: "invo" }));
  });
});
