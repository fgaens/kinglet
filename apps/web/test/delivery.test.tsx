import { RegistryProvider } from "@effect/atom-react";
import type {
  AccountId,
  DeliveryHold,
  IsoDateTime,
  MailboxId,
  MessageId,
  MessageListScope,
  MessageSummary,
  PendingDelivery,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedCard } from "../src/components/mail/FeedView.tsx";
import { MessageRow } from "../src/components/mail/MessageList.tsx";
import {
  SortingLine,
  SortingStatus,
  appearTime,
  sortingOf,
} from "../src/components/mail/SortingStatus.tsx";
import {
  keysFor,
  messageListAtom,
  messageListKey,
  parseMessageListKey,
  scopeKey,
  senderViewsKey,
} from "../src/state/mail.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const until = "2026-12-19T14:32:00.000Z" as IsoDateTime;
const by = appearTime(until);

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
});

const render = (element: ReactNode) => act(() => root.render(element));

const line = () => container.querySelector('[role="status"]')?.textContent ?? null;

const message: MessageSummary = {
  id: "m-news" as MessageId,
  accountId: "a1" as AccountId,
  mailboxId: "inbox-1" as MailboxId,
  subject: "This week in news",
  from: [{ name: "Weekly News", address: "news@example.org" }],
  to: [],
  cc: [],
  date: until,
  flags: { seen: false, flagged: false, answered: false, draft: false },
  hasAttachments: false,
  snippet: "Five stories you missed",
  size: 100,
};

const pending = (overrides: Partial<PendingDelivery>): PendingDelivery => ({
  count: 2,
  until,
  hold: null,
  ...overrides,
});

describe("Sorting line", () => {
  const cases: ReadonlyArray<readonly [PendingDelivery, string]> = [
    [pending({}), `Sorting 2 messages · They appear by ${by}`],
    [pending({ hold: "busy" }), `Sorting 2 messages · They appear by ${by}`],
    [
      pending({ hold: "noAgent" }),
      `Sorting 2 messages · No agent is signed in. They appear by ${by}`,
    ],
    [
      pending({ count: 1, hold: "usageLimit", detail: "Weekly limit is 92% used" }),
      `Sorting 1 message · Paused: Weekly limit is 92% used. They appear by ${by}`,
    ],
    [
      pending({ hold: "agentError" }),
      `Sorting 2 messages · The agent failed and will try again. They appear by ${by}`,
    ],
    [
      pending({ hold: "approval", detail: "Newsletters" }),
      `Sorting 2 messages · Newsletters waits for your approval. They appear by ${by}`,
    ],
  ];

  it.each(cases)("explains %j", (value, text) => {
    render(<SortingLine pending={value} shown={false} onToggle={vi.fn()} />);
    expect(line()).toBe(text);
    expect(container.querySelector("button")?.textContent).toBe("Show");
  });

  it("shows nothing when no mail waits or the scope has no sorting", () => {
    render(
      <SortingLine pending={pending({ count: 0, until: null })} shown={false} onToggle={vi.fn()} />,
    );
    expect(container.textContent).toBe("");
    render(<SortingLine pending={undefined} shown={false} onToggle={vi.fn()} />);
    expect(container.textContent).toBe("");
  });

  it("toggles Show and Hide", () => {
    const onToggle = vi.fn();
    render(<SortingLine pending={pending({})} shown onToggle={onToggle} />);
    const button = container.querySelector("button");
    expect(button?.textContent).toBe("Hide");
    expect(button?.getAttribute("aria-pressed")).toBe("true");
    act(() => button?.click());
    expect(onToggle).toHaveBeenCalledOnce();
  });
});

describe("Sorting badge", () => {
  const badges: ReadonlyArray<readonly [DeliveryHold | null, string]> = [
    [null, "Sorting"],
    ["busy", "Sorting"],
    ["noAgent", "No agent"],
    ["usageLimit", "Paused"],
    ["agentError", "Agent error"],
    ["approval", "Waits for approval"],
  ];

  it.each(badges)("labels a row held by %s", (hold, label) => {
    render(
      <ul>
        <MessageRow
          message={message}
          selected={false}
          accountColor={null}
          triage={undefined}
          snoozedUntil={undefined}
          sorting={sortingOf([{ messageId: message.id, hold }], message.id)}
          onOpen={vi.fn()}
        />
      </ul>,
    );
    expect(container.textContent).toContain(label);
  });

  it("shows no badge on a row that is not being sorted", () => {
    render(
      <ul>
        <MessageRow
          message={message}
          selected={false}
          accountColor={null}
          triage={undefined}
          snoozedUntil={undefined}
          sorting={sortingOf([], message.id)}
          onOpen={vi.fn()}
        />
      </ul>,
    );
    expect(container.textContent).not.toContain("Sorting");
  });

  it("labels a Feed card", () => {
    render(<FeedCard message={message} open={false} onToggle={vi.fn()} sorting="usageLimit" />);
    expect(container.textContent).toContain("Paused");
  });
});

describe("Show on one client", () => {
  const inbox: MessageListScope = { _tag: "allInboxes" };

  it("lists pending mail only on the client that pressed Show", () => {
    const second = document.createElement("div");
    document.body.append(second);
    const other = createRoot(second);
    const client = () => (
      <RegistryProvider>
        <SortingStatus scope={inbox} pending={pending({})} />
      </RegistryProvider>
    );
    render(client());
    act(() => other.render(client()));
    act(() => container.querySelector("button")?.click());
    expect(container.querySelector("button")?.textContent).toBe("Hide");
    expect(second.querySelector("button")?.textContent).toBe("Show");
    act(() => other.unmount());
    second.remove();
  });

  it("asks the server for pending mail only when shown", () => {
    const hidden = parseMessageListKey(messageListKey(inbox, 100, "hide"));
    const shown = parseMessageListKey(messageListKey(inbox, 100, "show"));
    expect(hidden).toEqual({ scope: inbox, limit: 100 });
    expect(shown).toEqual({ scope: inbox, limit: 100, pending: "show" });
    const sender: MessageListScope = { _tag: "sender", address: "a|b@example.org" };
    expect(parseMessageListKey(messageListKey(sender, 50, "show")).scope).toEqual(sender);
  });
});

describe("DeliveryChanged", () => {
  it("refreshes the lists, counts and senders, including an opened account inbox", () => {
    const accountInbox: MessageListScope = {
      _tag: "mailbox",
      mailboxId: "inbox-1" as MailboxId,
    };
    messageListAtom(messageListKey(accountInbox, 100));
    const keys = keysFor({ _tag: "DeliveryChanged", accountId: "a1" as AccountId });
    for (const key of [
      "messages:allInboxes",
      senderViewsKey,
      "mailboxes",
      "senders",
      scopeKey(accountInbox),
    ])
      expect(keys).toContain(key);
  });
});
