import type {
  DestinationSummary,
  IsoDateTime,
  MessageId,
  MessageSummary,
  ScreenedSender,
  SenderBundle,
  SenderInfo,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedCard } from "../src/components/mail/FeedView.tsx";
import { scopeTitle } from "../src/components/mail/MessageList.tsx";
import { BundleList } from "../src/components/mail/PaperTrailView.tsx";
import { AllowButton } from "../src/components/mail/ScreenerView.tsx";
import { sameScope } from "../src/components/mail/Sidebar.tsx";
import {
  DestinationsForm,
  listInput,
  proposalOf,
} from "../src/components/settings/DestinationsSection.tsx";
import { preselectedDestination } from "../src/hooks/useScreenerActions.ts";
import { scopeKeys } from "../src/state/mail.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const at = "2026-12-13T09:00:00.000Z" as IsoDateTime;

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
const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === label || candidate.textContent?.startsWith(label),
  );

const suggestion = (category: NonNullable<ScreenedSender["suggestion"]>["category"]) => ({
  category,
  reason: "Because",
  provider: "claude" as const,
  suggestedAt: at,
});

const screened = (overrides: Partial<ScreenedSender>): ScreenedSender => ({
  address: "news@example.org",
  name: "Weekly News",
  decision: "pending",
  decidedAt: at,
  destination: "imbox",
  suggestion: null,
  messageCount: 1,
  samples: [],
  unsubscribeMessageId: null,
  ...overrides,
});

const info = (overrides: Partial<SenderInfo>): SenderInfo => ({
  address: "news@example.org",
  name: "Weekly News",
  destination: "imbox",
  destinationChosen: false,
  notify: "default",
  decision: null,
  suggestion: null,
  messageCount: 3,
  unread: 1,
  latestAt: at,
  ...overrides,
});

describe("preselectedDestination", () => {
  it("follows the suggestion and falls back to the current destination", () => {
    expect(preselectedDestination(screened({ suggestion: suggestion("person") }))).toBe("imbox");
    expect(preselectedDestination(screened({ suggestion: suggestion("newsletter") }))).toBe("feed");
    expect(preselectedDestination(screened({ suggestion: suggestion("transactional") }))).toBe(
      "paperTrail",
    );
    expect(preselectedDestination(screened({ suggestion: suggestion("notification") }))).toBe(
      "paperTrail",
    );
    expect(
      preselectedDestination(screened({ suggestion: suggestion("outreach"), destination: "feed" })),
    ).toBe("feed");
    expect(preselectedDestination(screened({ destination: "paperTrail" }))).toBe("paperTrail");
  });
});

describe("AllowButton", () => {
  it("allows to the suggested destination or to one picked from the menu", () => {
    const onAllow = vi.fn();
    render(
      <AllowButton
        sender={screened({ suggestion: suggestion("newsletter") })}
        selected
        onAllow={onAllow}
      />,
    );
    const main = button("Allow news@example.org to The Feed");
    expect(main?.textContent).toContain("The Feed");
    act(() => main?.click());
    expect(onAllow).toHaveBeenLastCalledWith("feed");

    expect(container.querySelector('[role="menu"]')).toBeNull();
    act(() => button("Allow news@example.org to…")?.click());
    const items = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(items.map((item) => item.textContent)).toEqual([
      "Allow to Imbox",
      "Allow to The Feed",
      "Allow to Paper Trail",
    ]);
    act(() => items[2]?.click());
    expect(onAllow).toHaveBeenLastCalledWith("paperTrail");
    expect(container.querySelector('[role="menu"]')).toBeNull();
  });
});

describe("FeedCard", () => {
  const message: MessageSummary = {
    id: "m1" as MessageId,
    accountId: "a1" as MessageSummary["accountId"],
    mailboxId: "b1" as MessageSummary["mailboxId"],
    subject: "This week in tech",
    from: [{ name: "Weekly News", address: "news@example.org" }],
    to: [],
    cc: [],
    date: at,
    flags: { seen: false, flagged: false, answered: false, draft: false },
    hasAttachments: false,
    snippet: "Five stories you missed",
    size: 100,
  };

  it("shows a preview when closed and the content when open", () => {
    const onToggle = vi.fn();
    render(
      <FeedCard message={message} open={false} onToggle={onToggle}>
        <p>Full body</p>
      </FeedCard>,
    );
    const card = container.querySelector('[aria-label="This week in tech"]');
    expect(card?.textContent).toContain("Weekly News");
    expect(card?.textContent).toContain("Five stories you missed");
    expect(card?.querySelector('[aria-label="Unread"]')).not.toBeNull();
    expect(card?.textContent).not.toContain("Full body");
    act(() => button("Weekly News")?.click());
    expect(onToggle).toHaveBeenCalledOnce();

    render(
      <FeedCard message={message} open onToggle={onToggle}>
        <p>Full body</p>
      </FeedCard>,
    );
    expect(container.textContent).toContain("Full body");
    expect(container.textContent).not.toContain("Five stories you missed");
    expect(container.querySelector("article")?.getAttribute("aria-current")).toBe("true");
  });
});

describe("BundleList", () => {
  const bundle = (overrides: Partial<SenderBundle>): SenderBundle => ({
    address: "orders@example.com",
    name: "Example Shop",
    count: 2,
    unread: 1,
    latestMessageId: "m2" as MessageId,
    latestSubject: "Order 2",
    latestAt: at,
    ...overrides,
  });

  it("shows one row per sender with count and latest subject", () => {
    render(
      <BundleList
        bundles={[
          bundle({}),
          bundle({
            address: "alerts@example.net",
            name: "",
            count: 1,
            unread: 0,
            latestSubject: "Login alert",
          }),
        ]}
        empty="Nothing here"
        selectedId={null}
        onOpen={vi.fn()}
      />,
    );
    const rows = [...container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")];
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Example Shop, 2 messages",
      "alerts@example.net, 1 message",
    ]);
    expect(rows[0]?.textContent).toContain("Order 2");
    expect(rows[0]?.querySelector('[aria-label="Unread"]')).not.toBeNull();
    expect(rows[1]?.querySelector('[aria-label="Unread"]')).toBeNull();

    render(<BundleList bundles={[]} empty="Nothing here" selectedId={null} onOpen={vi.fn()} />);
    expect(container.textContent).toContain("Nothing here");
  });
});

describe("proposalOf", () => {
  it("proposes only untouched, wanted senders whose category leaves the Imbox", () => {
    expect(proposalOf(info({ suggestion: suggestion("newsletter") }))).toBe("feed");
    expect(proposalOf(info({ suggestion: suggestion("notification") }))).toBe("paperTrail");
    expect(proposalOf(info({ suggestion: suggestion("person") }))).toBeNull();
    expect(proposalOf(info({ suggestion: suggestion("outreach") }))).toBeNull();
    expect(
      proposalOf(info({ suggestion: suggestion("newsletter"), destinationChosen: true })),
    ).toBeNull();
    expect(proposalOf(info({ suggestion: suggestion("newsletter"), decision: "pending" }))).toBe(
      null,
    );
  });
});

describe("DestinationsForm", () => {
  const summary: DestinationSummary = {
    imbox: { senders: 12, unread: 3 },
    feed: { senders: 1, unread: 0 },
    paperTrail: { senders: 4, unread: 2 },
    proposals: 1,
    unsuggested: 5,
  };
  const handlers = () => ({
    onQuery: vi.fn(),
    onFilter: vi.fn(),
    onSuggest: vi.fn(),
    onApplyAll: vi.fn(),
    onSetDestination: vi.fn(),
    onSetNotify: vi.fn(),
    onDecide: vi.fn(),
  });

  it("shows counts, suggestions and an editable sender list", () => {
    const on = handlers();
    render(
      <DestinationsForm
        summary={summary}
        list={{
          total: 2,
          senders: [
            info({ suggestion: { ...suggestion("newsletter"), reason: "Weekly digest" } }),
            info({
              address: "jane@example.com",
              name: "Jane Doe",
              decision: "allowed",
              destination: "imbox",
              destinationChosen: true,
            }),
          ],
        }}
        query=""
        filter={null}
        screenerOn={false}
        canSuggest
        busy={false}
        error={null}
        {...on}
      />,
    );
    const counts = container.querySelector('[aria-label="Senders per destination"]');
    expect(counts?.textContent).toContain("Imbox12 senders");
    expect(counts?.textContent).toContain("The Feed1 sender");
    expect(counts?.textContent).toContain("Paper Trail4 senders");
    expect(container.textContent).toContain("The assistant suggests moving 1 sender");

    act(() => button("Suggest destinations")?.click());
    expect(on.onSuggest).toHaveBeenCalledOnce();
    act(() => button("Apply all 1")?.click());
    expect(on.onApplyAll).toHaveBeenCalledOnce();

    const news = container.querySelector('[aria-label="news@example.org"]');
    expect(news?.textContent).toContain("Newsletter: Weekly digest");
    act(() => button("Move to The Feed")?.click());
    expect(on.onSetDestination).toHaveBeenLastCalledWith("news@example.org", "feed");

    const jane = container.querySelector('[aria-label="jane@example.com"]');
    expect(jane?.textContent).not.toContain("Allowed");
    const paperTrail = jane?.querySelector<HTMLButtonElement>('[aria-label="Paper Trail"]');
    expect(jane?.querySelector('[aria-label="Imbox"]')?.getAttribute("aria-checked")).toBe("true");
    act(() => paperTrail?.click());
    expect(on.onSetDestination).toHaveBeenLastCalledWith("jane@example.com", "paperTrail");
    expect(button("Screen out")).toBeUndefined();

    act(() => button("Suggested")?.click());
    expect(on.onFilter).toHaveBeenLastCalledWith("proposals");
    act(() => button("The Feed")?.click());
    expect(on.onFilter).toHaveBeenLastCalledWith("feed");
  });

  it("lets the screening decision change while the Screener is on", () => {
    const on = handlers();
    render(
      <DestinationsForm
        summary={{ ...summary, proposals: 0, unsuggested: 0 }}
        list={{
          total: 3,
          senders: [info({ address: "sales@example.org", name: "", decision: "denied" })],
        }}
        query="sales"
        filter={null}
        screenerOn
        canSuggest
        busy={false}
        error="Could not save the decision"
        {...on}
      />,
    );
    const row = container.querySelector('[aria-label="sales@example.org"]');
    expect(row?.textContent).toContain("Screened out");
    expect(button("Suggest destinations")).toBeUndefined();
    expect(button("Suggested")).toBeUndefined();
    expect(container.textContent).toContain("Showing 1 of 3");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not save");
    act(() => button("Allow")?.click());
    expect(on.onDecide).toHaveBeenLastCalledWith("sales@example.org", "allowed");
  });

  it("builds list queries from search and filter", () => {
    expect(listInput("", null)).toEqual({ limit: 100 });
    expect(listInput(" shop ", "paperTrail")).toEqual({
      limit: 100,
      query: "shop",
      destination: "paperTrail",
    });
    expect(listInput("", "proposals")).toEqual({ limit: 100, proposals: true });
  });
});

describe("destination scopes", () => {
  it("names, compares and keys the new scopes", () => {
    const feed = { _tag: "destination", destination: "feed" } as const;
    expect(scopeTitle({ _tag: "allInboxes" })).toBe("Imbox");
    expect(scopeTitle(feed)).toBe("The Feed");
    expect(sameScope(feed, { _tag: "destination", destination: "feed" })).toBe(true);
    expect(sameScope(feed, { _tag: "destination", destination: "paperTrail" })).toBe(false);
    expect(scopeKeys(feed)).toEqual(["messages:feed", "messages:senderViews"]);
    expect(scopeKeys({ _tag: "allInboxes" })).toEqual([
      "messages:allInboxes",
      "messages:senderViews",
    ]);
    expect(scopeKeys({ _tag: "snoozed" })).toEqual(["messages:snoozed"]);
  });
});
