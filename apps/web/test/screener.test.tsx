import type { IsoDateTime, MessageId, ScreenedSender } from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { batchActions, SenderList } from "../src/components/mail/ScreenerView.tsx";
import { ScreenerSettingsForm } from "../src/components/settings/ScreenerSection.tsx";
import { shortcutFor, type ScreenerShortcuts } from "../src/hooks/useMailShortcuts.ts";
import type { MessageActions } from "../src/hooks/useMessageActions.ts";
import { afterRemoval, neighbour } from "../src/hooks/useScreenerActions.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const at = "2026-12-13T09:00:00.000Z" as IsoDateTime;

const sender = (overrides: Partial<ScreenedSender>): ScreenedSender => ({
  address: "sales@example.org",
  name: "Acme Sales",
  decision: "pending",
  decidedAt: at,
  destination: "imbox",
  suggestion: null,
  messageCount: 2,
  samples: [
    { messageId: "m1" as MessageId, subject: "Grow your pipeline", date: at },
    { messageId: "m2" as MessageId, subject: "Quick question", date: at },
  ],
  unsubscribeMessageId: null,
  ...overrides,
});

const suggestion = (category: NonNullable<ScreenedSender["suggestion"]>["category"]) => ({
  category,
  reason: "Because",
  provider: "claude" as const,
  suggestedAt: at,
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
});

const render = (element: ReactNode) => act(() => root.render(element));
const button = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === label || candidate.textContent?.startsWith(label),
  );

describe("SenderList", () => {
  const jane = sender({
    address: "jane.doe@example.com",
    name: "Jane Doe",
    messageCount: 1,
    samples: [{ messageId: "m3" as MessageId, subject: "Dinner plans", date: at }],
    suggestion: suggestion("person"),
  });
  const sales = sender({ suggestion: { ...suggestion("outreach"), reason: "Sales pitch" } });

  it("shows each pending sender with samples, count, suggestion and actions", () => {
    const onDecide = vi.fn();
    const onOpen = vi.fn();
    render(
      <SenderList
        view="pending"
        senders={[sales, jane]}
        selected={sales.address}
        onSelect={vi.fn()}
        onOpen={onOpen}
        onDecide={onDecide}
      />,
    );
    const card = container.querySelector('[aria-label="sales@example.org"]');
    expect(card?.getAttribute("aria-current")).toBe("true");
    expect(card?.textContent).toContain("Acme Sales");
    expect(card?.textContent).toContain("2 messages");
    expect(card?.textContent).toContain("Cold outreach");
    expect(card?.textContent).toContain("Sales pitch");
    expect(card?.textContent).toContain("Quick question");

    act(() => button("Deny sales@example.org")?.click());
    expect(onDecide).toHaveBeenLastCalledWith(["sales@example.org"], "denied", undefined);
    act(() => button("Allow jane.doe@example.com to Inbox")?.click());
    expect(onDecide).toHaveBeenLastCalledWith(["jane.doe@example.com"], "allowed", "imbox");
    act(() => button("Dinner plans")?.click());
    expect(onOpen).toHaveBeenCalledWith("m3");

    act(() => button("Allow all people")?.click());
    expect(onDecide).toHaveBeenLastCalledWith(["jane.doe@example.com"], "allowed", "imbox");
    act(() => button("Deny all cold outreach")?.click());
    expect(onDecide).toHaveBeenLastCalledWith(["sales@example.org"], "denied", undefined);
  });

  it("offers Deny & unsubscribe only for pending senders that can be unsubscribed", () => {
    const onDenyAndUnsubscribe = vi.fn();
    const onDecide = vi.fn();
    const newsletter = sender({
      address: "news@example.org",
      name: "Weekly News",
      unsubscribeMessageId: "m9" as MessageId,
    });
    render(
      <SenderList
        view="pending"
        senders={[newsletter, sales]}
        selected={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onDecide={onDecide}
        onDenyAndUnsubscribe={onDenyAndUnsubscribe}
      />,
    );
    expect(button("Deny and unsubscribe from sales@example.org")).toBeUndefined();
    act(() => button("Deny and unsubscribe from news@example.org")?.click());
    expect(onDenyAndUnsubscribe).toHaveBeenCalledWith(newsletter);
    expect(onDecide).not.toHaveBeenCalled();

    render(
      <SenderList
        view="denied"
        senders={[{ ...newsletter, decision: "denied" }]}
        selected={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onDecide={onDecide}
        onDenyAndUnsubscribe={onDenyAndUnsubscribe}
      />,
    );
    expect(button("Deny and unsubscribe from news@example.org")).toBeUndefined();
  });

  it("only offers Allow for screened-out senders and has empty states", () => {
    render(
      <SenderList
        view="denied"
        senders={[sender({ decision: "denied", suggestion: suggestion("outreach") })]}
        selected={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onDecide={vi.fn()}
      />,
    );
    expect(button("Allow sales@example.org to Inbox")).toBeDefined();
    expect(button("Deny sales@example.org")).toBeUndefined();
    expect(button("Deny all cold outreach")).toBeUndefined();

    render(
      <SenderList
        view="pending"
        senders={[]}
        selected={null}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onDecide={vi.fn()}
      />,
    );
    expect(container.textContent).toContain("No one is waiting");
  });

  it("builds batch actions only for suggested categories", () => {
    expect(batchActions([sender({})])).toEqual([]);
    expect(
      batchActions([
        sender({ address: "a@example.com", suggestion: suggestion("person") }),
        sender({ address: "b@example.com", suggestion: suggestion("person") }),
        sender({ address: "c@example.com", suggestion: suggestion("transactional") }),
        sender({ address: "d@example.com", suggestion: suggestion("newsletter") }),
        sender({ address: "e@example.com", suggestion: suggestion("notification") }),
        sender({ address: "f@example.com", suggestion: suggestion("outreach") }),
      ]),
    ).toEqual([
      {
        label: "Allow all people",
        decision: "allowed",
        destination: "imbox",
        addresses: ["a@example.com", "b@example.com"],
      },
      {
        label: "Allow all newsletters",
        decision: "allowed",
        destination: "feed",
        addresses: ["d@example.com"],
      },
      {
        label: "Allow all receipts and notifications",
        decision: "allowed",
        destination: "paperTrail",
        addresses: ["c@example.com", "e@example.com"],
      },
      { label: "Deny all cold outreach", decision: "denied", addresses: ["f@example.com"] },
    ]);
  });
});

describe("sender selection", () => {
  const list = ["a", "b", "c"];

  it("moves through the list and stays at the ends", () => {
    expect(neighbour(list, null, 1)).toBe("a");
    expect(neighbour(list, "a", 1)).toBe("b");
    expect(neighbour(list, "c", 1)).toBe("c");
    expect(neighbour(list, "a", -1)).toBe("a");
    expect(neighbour([], null, 1)).toBeNull();
  });

  it("selects the next sender after a decision", () => {
    expect(afterRemoval(list, ["b"], "b")).toBe("c");
    expect(afterRemoval(list, ["c"], "c")).toBe("b");
    expect(afterRemoval(list, ["a"], "b")).toBe("b");
    expect(afterRemoval(["a"], ["a"], "a")).toBeNull();
  });
});

describe("Screener shortcuts", () => {
  const messageActions = () =>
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
  const press = (key: string) => ({
    key,
    target: document.body,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
  });

  it("maps j, k, y and n to senders and keeps the other keys", () => {
    const mail = messageActions();
    const screener: ScreenerShortcuts = {
      next: vi.fn(),
      previous: vi.fn(),
      allow: vi.fn(),
      deny: vi.fn(),
    };
    shortcutFor(press("j"), mail, screener)?.();
    shortcutFor(press("k"), mail, screener)?.();
    shortcutFor(press("y"), mail, screener)?.();
    shortcutFor(press("n"), mail, screener)?.();
    shortcutFor(press("c"), mail, screener)?.();
    expect(screener.next).toHaveBeenCalledOnce();
    expect(screener.previous).toHaveBeenCalledOnce();
    expect(screener.allow).toHaveBeenCalledOnce();
    expect(screener.deny).toHaveBeenCalledOnce();
    expect(mail.next).not.toHaveBeenCalled();
    expect(mail.compose).toHaveBeenCalledOnce();
    expect(shortcutFor(press("y"), mail, null)).toBeNull();
    shortcutFor(press("j"), mail, null)?.();
    expect(mail.next).toHaveBeenCalledOnce();
  });
});

describe("ScreenerSettingsForm", () => {
  const switchFor = (id: string) =>
    container.querySelector<HTMLElement>(`[role="switch"][aria-labelledby="${id}-label"]`);

  it("turns the Screener on and keeps the move switch disabled while off", () => {
    const onChange = vi.fn();
    render(
      <ScreenerSettingsForm
        settings={{ enabled: false, moveScreenedOut: false }}
        summary={{ pending: 0, denied: 0, grandfathered: 0 }}
        saving={false}
        error={null}
        onChange={onChange}
      />,
    );
    expect(container.textContent).toContain("never deleted");
    expect(switchFor("screener-move")?.getAttribute("aria-disabled")).toBe("true");
    expect(switchFor("screener-enabled")?.getAttribute("aria-checked")).toBe("false");
    expect(container.querySelector('[role="status"]')).toBeNull();
    act(() => switchFor("screener-enabled")?.click());
    expect(onChange).toHaveBeenCalledWith({ enabled: true });
  });

  it("reports the senders allowed up front", () => {
    const onChange = vi.fn();
    render(
      <ScreenerSettingsForm
        settings={{ enabled: true, moveScreenedOut: false }}
        summary={{ pending: 2, denied: 0, grandfathered: 3 }}
        saving={false}
        error="Could not save settings: disk full"
        onChange={onChange}
      />,
    );
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "3 senders you already knew were allowed up front. 2 senders waiting.",
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("disk full");
    act(() => switchFor("screener-move")?.click());
    expect(onChange).toHaveBeenCalledWith({ moveScreenedOut: true });
  });
});
