import type {
  Account,
  AccountId,
  IsoDateTime,
  Mailbox,
  MailboxId,
  MessageId,
  MessageSummary,
  SearchScope,
  ServerSearchState,
} from "@kinglet/contracts";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageRow } from "../src/components/mail/MessageList.tsx";
import {
  SearchBar,
  SearchField,
  SearchHint,
  ServerSearchStatus,
} from "../src/components/mail/SearchBar.tsx";
import { sameScope } from "../src/components/mail/Sidebar.tsx";
import { shortcutFor } from "../src/hooks/useMailShortcuts.ts";
import type { MessageActions } from "../src/hooks/useMessageActions.ts";
import { selectionAfterRemoval } from "../src/lib/accounts.ts";
import { SEARCH_DEBOUNCE_MS, searchExit, searchPlaces } from "../src/lib/search.ts";
import {
  emptySearch,
  messageListKey,
  parseMessageListKey,
  scopeKey,
  scopeKeys,
  searchKey,
  type SearchOrigin,
} from "../src/state/mail.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const at = "2026-12-13T09:00:00.000Z" as IsoDateTime;
const jane = "acc-1" as AccountId;
const sam = "acc-2" as AccountId;

const search = (overrides: Partial<SearchScope> = {}): SearchScope => ({
  ...emptySearch(),
  ...overrides,
});

const mailbox = (id: string, accountId: AccountId, name: string, role: Mailbox["role"]) =>
  ({
    id: id as MailboxId,
    accountId,
    path: name,
    name,
    role,
    unread: 0,
    total: 0,
  }) satisfies Mailbox;

const inbox = mailbox("box-1", jane, "INBOX", "inbox");
const receipts = mailbox("box-2", jane, "Receipts", "other");
const samInbox = mailbox("box-3", sam, "INBOX", "inbox");
const mailboxes = [inbox, receipts, samInbox];

const account = (id: AccountId, email: string) =>
  ({
    id,
    provider: "imap",
    preset: "icloud",
    email,
    displayName: "Jane Doe",
    signature: "",
    color: null,
    config: {
      imap: { host: "mail.example.com", port: 993, security: "tls" },
      smtp: { host: "mail.example.com", port: 465, security: "tls" },
      username: email,
    },
    auth: { _tag: "password" },
    syncStatus: { _tag: "idle", lastSyncedAt: null },
    createdAt: at,
  }) satisfies Account;

const accounts = [account(jane, "jane@example.com"), account(sam, "sam@example.net")];

const actions = () =>
  ({
    current: null,
    snoozedUntil: null,
    snooze: vi.fn(),
    unsnooze: vi.fn(),
    openSnooze: vi.fn(),
    currentDestination: null,
    moveSender: vi.fn(),
    openMoveSender: vi.fn(),
    watched: false,
    toggleWatch: vi.fn(),
    senderNotify: "default",
    setSenderNotify: vi.fn(),
    muted: false,
    toggleMute: vi.fn(),
    inReplyLater: false,
    toggleReplyLater: vi.fn(),
    focusReply: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    archive: vi.fn(),
    trash: vi.fn(),
    toggleFlag: vi.fn(),
    toggleRead: vi.fn(),
    reply: vi.fn(),
    compose: vi.fn(),
    ask: vi.fn(),
    readingAloud: false,
    replyLaterDraft: null,
    openAiDraft: vi.fn(),
    moveToFolder: vi.fn(),
    markJunk: vi.fn(),
    notJunk: vi.fn(),
    folderRole: null,
    archiveRole: null,
    folders: [],
    agentAvailable: false,
    draftWithAgent: vi.fn(),
    discardAiDraft: vi.fn(),
    searchSender: vi.fn(),
    copySender: vi.fn(),
    showInFolder: vi.fn(),
    toggleReadAloud: vi.fn(),
  }) satisfies MessageActions;

const press = (key: string, target: EventTarget | null = document.body) => ({
  key,
  target,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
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
const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === label || candidate.textContent?.trim() === label,
  );
const type = (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const key = (target: Element, name: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
  });

describe("search list state", () => {
  it("keeps a | in the search text when reading the list key", () => {
    const scope = search({ query: "a|b", unread: true });
    expect(parseMessageListKey(messageListKey(scope, 200))).toEqual({ scope, limit: 200 });
  });

  it("shares one reactivity key for all searches", () => {
    expect(scopeKey(search({ query: "invoice" }))).toBe(searchKey);
    expect(scopeKeys(search({ query: "invoice", accountId: jane }))).toEqual([searchKey]);
  });

  it("compares search scopes by text, place and filters", () => {
    expect(sameScope(search({ query: "invoice" }), search({ query: "invoice" }))).toBe(true);
    expect(sameScope(search({ query: "invoice" }), search({ query: "receipt" }))).toBe(false);
    expect(
      sameScope(search({ query: "invoice" }), search({ query: "invoice", attachments: true })),
    ).toBe(false);
    expect(sameScope(search(), { _tag: "allInboxes" })).toBe(false);
  });

  it("leaves a search of a removed account or of one of its folders", () => {
    const leave = (scope: SearchScope) =>
      selectionAfterRemoval({ accountId: jane, scope, mailboxes, selectedMessage: undefined });
    expect(leave(search({ query: "invoice", accountId: jane })).scope).toEqual({
      _tag: "allInboxes",
    });
    expect(
      leave(search({ query: "invoice", accountId: jane, mailboxId: receipts.id })).scope,
    ).toEqual({ _tag: "allInboxes" });
  });

  it("keeps a search of all mail or of another account", () => {
    const all = search({ query: "invoice" });
    const other = search({ query: "invoice", accountId: sam, mailboxId: samInbox.id });
    for (const scope of [all, other]) {
      expect(
        selectionAfterRemoval({ accountId: jane, scope, mailboxes, selectedMessage: undefined }),
      ).toEqual({ scope, clearMessage: false });
    }
  });
});

describe("opening and closing search", () => {
  const controls = (active: boolean) => ({ active, open: vi.fn(), close: vi.fn() });

  it("opens with the sidebar field", () => {
    const onOpen = vi.fn();
    render(<SearchField active={false} onOpen={onOpen} />);
    act(() => button("Search mail (/)")?.click());
    expect(onOpen).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("/");
  });

  it("opens with / and closes with Escape", () => {
    const closed = controls(false);
    expect(shortcutFor(press("/"), actions(), null, closed)).toBe(closed.open);
    expect(shortcutFor(press("Escape"), actions(), null, closed)).toBeNull();
    const open = controls(true);
    expect(shortcutFor(press("Escape"), actions(), null, open)).toBe(open.close);
  });

  it("opens before the Screener keys", () => {
    const closed = controls(false);
    const screener = { next: vi.fn(), previous: vi.fn(), allow: vi.fn(), deny: vi.fn() };
    expect(shortcutFor(press("/"), actions(), screener, closed)).toBe(closed.open);
  });

  it("types / in a reply instead of opening search", () => {
    const reply = document.createElement("textarea");
    document.body.append(reply);
    expect(shortcutFor(press("/", reply), actions(), null, controls(false))).toBeNull();
    expect(shortcutFor(press("Escape", reply), actions(), null, controls(true))).toBeNull();
    reply.remove();
  });

  it("returns to the view and message the user came from", () => {
    const feed: SearchOrigin = {
      scope: { _tag: "destination", destination: "feed" },
      listView: "messages",
      messageId: "msg-1" as MessageId,
    };
    expect(searchExit(feed, mailboxes)).toBe(feed);
    const screener: SearchOrigin = {
      scope: { _tag: "allInboxes" },
      listView: "screener",
      messageId: null,
    };
    expect(searchExit(screener, mailboxes)).toBe(screener);
  });

  it("returns to the view the user went to from search", () => {
    for (const listView of ["screener", "followUps"] as const) {
      const left: SearchOrigin = { scope: search({ query: "invoice" }), listView, messageId: null };
      expect(searchExit(left, mailboxes)).toEqual({
        scope: { _tag: "allInboxes" },
        listView,
        messageId: null,
      });
    }
  });

  it("returns to all inboxes when the folder it came from is gone", () => {
    const gone: SearchOrigin = {
      scope: { _tag: "mailbox", mailboxId: "box-9" as MailboxId },
      listView: "messages",
      messageId: "msg-1" as MessageId,
    };
    const inboxes = { scope: { _tag: "allInboxes" }, listView: "messages", messageId: null };
    expect(searchExit(gone, mailboxes)).toEqual(inboxes);
    expect(searchExit(null, mailboxes)).toEqual(inboxes);
  });

  it("shows a hint without search text", () => {
    render(<SearchHint />);
    expect(container.textContent).toContain("Type to search subjects, people and text.");
  });
});

describe("search places", () => {
  it("offers all mail, each account and the folder the user came from", () => {
    const origin: SearchOrigin = {
      scope: { _tag: "mailbox", mailboxId: receipts.id },
      listView: "messages",
      messageId: null,
    };
    expect(searchPlaces(accounts, mailboxes, origin).map((place) => place.label)).toEqual([
      "All mail",
      "jane@example.com",
      "sam@example.net",
      "Receipts",
    ]);
  });

  it("offers only all mail with one account and no folder", () => {
    const origin: SearchOrigin = {
      scope: { _tag: "destination", destination: "feed" },
      listView: "messages",
      messageId: null,
    };
    expect(searchPlaces([accounts[0]!], mailboxes, origin)).toEqual([
      { value: "all", label: "All mail", accountId: null, mailboxId: null },
    ]);
  });
});

describe("SearchBar", () => {
  const props = (scope: SearchScope) => ({
    scope,
    places: searchPlaces(accounts, mailboxes, {
      scope: { _tag: "mailbox", mailboxId: receipts.id },
      listView: "messages",
      messageId: null,
    }),
    focusRequest: 0,
    updating: false,
    onChange: vi.fn(),
    onSearchServer: vi.fn(),
    onFirstResult: vi.fn(() => true),
    onClose: vi.fn(),
    onShowFolders: vi.fn(),
  });
  const field = () => container.querySelector<HTMLInputElement>('input[aria-label="Search mail"]')!;

  it("puts the cursor in the field", () => {
    render(<SearchBar {...props(search())} />);
    expect(document.activeElement).toBe(field());
  });

  it("updates the results shortly after typing stops, without searching the server", () => {
    vi.useFakeTimers();
    const bar = props(search());
    render(<SearchBar {...bar} />);
    act(() => type(field(), "jane invoice"));
    expect(bar.onChange).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
    expect(bar.onChange).toHaveBeenCalledWith(search({ query: "jane invoice" }));
    expect(bar.onSearchServer).not.toHaveBeenCalled();
  });

  it("searches the mail server on Enter", () => {
    const bar = props(search({ query: "rent" }));
    render(<SearchBar {...bar} />);
    act(() => type(field(), "rental"));
    key(field(), "Enter");
    expect(bar.onChange).toHaveBeenCalledWith(search({ query: "rental" }));
    expect(bar.onSearchServer).toHaveBeenCalledWith(search({ query: "rental" }));
  });

  it("opens the first result with the down arrow and leaves the field", () => {
    const bar = props(search({ query: "invoice" }));
    render(<SearchBar {...bar} />);
    key(field(), "ArrowDown");
    expect(bar.onFirstResult).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(field());
  });

  it("opens the first result of the text typed just before the down arrow", () => {
    const lists: Record<string, ReadonlyArray<string>> = {
      lunch: ["Lunch on Friday"],
      invoice: ["Invoice 42", "Invoice 41"],
    };
    function Results(results: {
      readonly loaded: ReadonlySet<string>;
      readonly onOpen: (subject: string) => void;
    }) {
      const [scope, setScope] = useState(search({ query: "lunch" }));
      const updating = !results.loaded.has(scope.query);
      const visible = updating ? [] : (lists[scope.query] ?? []);
      return (
        <SearchBar
          {...props(scope)}
          updating={updating}
          onChange={setScope}
          onFirstResult={() => {
            const first = visible[0];
            if (first === undefined) return false;
            results.onOpen(first);
            return true;
          }}
        />
      );
    }
    const opened = vi.fn();
    const show = (loaded: ReadonlyArray<string>) =>
      render(<Results loaded={new Set(loaded)} onOpen={opened} />);
    show(["lunch"]);
    act(() => type(field(), "invoice"));
    key(field(), "ArrowDown");
    expect(opened).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field());
    show(["lunch", "invoice"]);
    expect(opened).toHaveBeenCalledExactlyOnceWith("Invoice 42");
    expect(document.activeElement).not.toBe(field());
  });

  it("closes with Escape and the close button", () => {
    const bar = props(search({ query: "invoice" }));
    render(<SearchBar {...bar} />);
    key(field(), "Escape");
    act(() => button("Close search")?.click());
    expect(bar.onClose).toHaveBeenCalledTimes(2);
  });

  it("chooses the place and filters", () => {
    const bar = props(search({ query: "invoice" }));
    render(<SearchBar {...bar} />);
    const place = container.querySelector<HTMLSelectElement>('select[aria-label="Search in"]')!;
    expect([...place.options].map((option) => option.textContent)).toEqual([
      "All mail",
      "jane@example.com",
      "sam@example.net",
      "Receipts",
    ]);
    act(() => {
      place.value = `mailbox:${receipts.id}`;
      place.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(bar.onChange).toHaveBeenLastCalledWith(
      search({ query: "invoice", accountId: jane, mailboxId: receipts.id }),
    );
    act(() => button("Attachments")?.click());
    expect(bar.onChange).toHaveBeenLastCalledWith(search({ query: "invoice", attachments: true }));
    act(() => button("Unread")?.click());
    expect(bar.onChange).toHaveBeenLastCalledWith(search({ query: "invoice", unread: true }));
  });
});

describe("search results", () => {
  const message: MessageSummary = {
    id: "msg-1" as MessageId,
    accountId: jane,
    mailboxId: receipts.id,
    subject: "Invoice 42",
    from: [{ name: "Jane Doe", address: "jane@example.com" }],
    to: [{ name: "", address: "sam@example.net" }],
    cc: [],
    date: at,
    snippet: "Your invoice",
    flags: { seen: true, flagged: false, answered: false, draft: false },
    hasAttachments: true,
    size: 2048,
  };

  it("shows the folder of each result", () => {
    render(
      <ul>
        <MessageRow
          message={message}
          selected={false}
          accountColor={null}
          triage={undefined}
          snoozedUntil={undefined}
          folder="Receipts"
          onOpen={vi.fn()}
        />
      </ul>,
    );
    expect(container.textContent).toContain("Receipts");
    expect(container.textContent).toContain("Invoice 42");
  });
});

describe("ServerSearchStatus", () => {
  const state = (overrides: Partial<ServerSearchState>): ServerSearchState => ({
    status: "done",
    hasMore: false,
    failed: [],
    ...overrides,
  });
  const show = (props: {
    readonly query?: string;
    readonly state?: ServerSearchState | undefined;
    readonly empty?: boolean;
  }) => {
    const onSearch = vi.fn();
    render(
      <ServerSearchStatus
        query={props.query ?? "invoice"}
        state={props.state}
        empty={props.empty ?? false}
        onSearch={onSearch}
      />,
    );
    return onSearch;
  };

  it("offers to search the mail server when nothing was found in Kinglet", () => {
    const onSearch = show({ state: state({ status: "none" }), empty: true });
    expect(container.textContent).toContain("Nothing found in the mail in Kinglet.");
    act(() => button("Search the mail server")?.click());
    expect(onSearch).toHaveBeenCalledOnce();
  });

  it("offers to search the mail server below results", () => {
    show({ state: undefined });
    expect(container.textContent).not.toContain("Nothing found");
    expect(button("Search the mail server")).toBeDefined();
  });

  it("does not offer it for a single character", () => {
    show({ query: "a", state: state({ status: "none" }), empty: true });
    expect(button("Search the mail server")).toBeUndefined();
  });

  it("shows that the search is running", () => {
    show({ state: state({ status: "running" }) });
    expect(container.textContent).toContain("Searching the mail server…");
    expect(container.querySelector("button")).toBeNull();
  });

  it("shows that the server was searched", () => {
    show({ state: state({}) });
    expect(container.textContent).toContain("Searched the mail server too.");
    expect(container.querySelector("button")).toBeNull();
    show({ state: state({}), empty: true });
    expect(container.textContent).toContain("Nothing found in Kinglet or on the mail server.");
  });

  it("offers to find more", () => {
    const onSearch = show({ state: state({ hasMore: true }) });
    act(() => button("Find more")?.click());
    expect(onSearch).toHaveBeenCalledOnce();
  });

  it("names a failed account with the reason and offers to try again", () => {
    const onSearch = show({
      state: state({
        hasMore: true,
        failed: [{ accountId: jane, email: "jane@example.com", message: "Connection refused" }],
      }),
    });
    expect(container.textContent).toContain(
      "Could not search jane@example.com: Connection refused",
    );
    expect(button("Find more")).toBeUndefined();
    act(() => button("Try again")?.click());
    expect(onSearch).toHaveBeenCalledOnce();
  });
});
