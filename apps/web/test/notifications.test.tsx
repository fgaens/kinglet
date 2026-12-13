import type {
  Account,
  AccountId,
  ConversationId,
  DestinationSummary,
  IsoDateTime,
  MessageId,
  NotificationSettings,
  SenderInfo,
  WatchedConversation,
} from "@kinglet/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotifyMenuContent } from "../src/components/mail/NotifyMenu.tsx";
import { DestinationsForm } from "../src/components/settings/DestinationsSection.tsx";
import { NotificationsForm } from "../src/components/settings/NotificationsSection.tsx";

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

const sender = (overrides: Partial<SenderInfo>): SenderInfo => ({
  address: "jane@example.com",
  name: "Jane Doe",
  destination: "imbox",
  destinationChosen: false,
  notify: "default",
  decision: null,
  suggestion: null,
  messageCount: 2,
  unread: 0,
  latestAt: at,
  ...overrides,
});

const account = {
  id: "a1" as AccountId,
  email: "jane@example.com",
} as Account;

const watched: WatchedConversation = {
  id: "w1" as ConversationId,
  accountId: "a1" as AccountId,
  subject: "Offsite plans",
  watchedAt: at,
  messageIds: ["m1" as MessageId],
};

const handlers = () => ({
  onDevice: vi.fn(),
  onChange: vi.fn(),
  onResetSender: vi.fn(),
  onUnwatch: vi.fn(),
});

const form = (
  overrides: Partial<Parameters<typeof NotificationsForm>[0]> = {},
  on = handlers(),
) => (
  <NotificationsForm
    device={{ supported: true, enabled: true, blocked: false }}
    settings={DEFAULT_SERVER_SETTINGS.notifications}
    senders={[
      sender({ notify: "always" }),
      sender({ address: "deals@example.com", name: "", notify: "never" }),
    ]}
    conversations={[watched]}
    accounts={[account]}
    agentAvailable
    saving={false}
    error={null}
    {...on}
    {...overrides}
  />
);

const byLabel = (label: string) => container.querySelector(`[aria-label="${label}"]`);
const switchFor = (id: string) =>
  container.querySelector<HTMLElement>(`[role="switch"][aria-labelledby="${id}-label"]`);

describe("NotificationsForm", () => {
  it("shows the device switch, the policy, assistant switches and both lists", () => {
    render(form());
    expect(switchFor("notify-desktop")?.getAttribute("aria-checked")).toBe("true");
    const radios = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((radio) => [radio.value, radio.checked])).toEqual([
      ["imbox", true],
      ["selected", false],
      ["smart", false],
    ]);
    expect(container.textContent).toContain("Uses your agent's tokens");
    expect(byLabel("jane@example.com")?.textContent).toContain("Jane Doe");
    expect(byLabel("jane@example.com")?.textContent).toContain("Always");
    expect(byLabel("deals@example.com")?.textContent).toContain("Never");
    expect(byLabel("Offsite plans")?.textContent).toContain("jane@example.com");
    for (const key of ["finished", "approval", "question", "failed"]) {
      expect(switchFor(`notify-assistant-${key}`)?.getAttribute("aria-checked")).toBe("true");
    }
  });

  it("reports changes", () => {
    const on = handlers();
    render(form({}, on));
    act(() => container.querySelector<HTMLInputElement>('input[value="smart"]')?.click());
    expect(on.onChange).toHaveBeenLastCalledWith({ newMail: "smart" });
    act(() => switchFor("notify-assistant-finished")?.click());
    expect(on.onChange).toHaveBeenLastCalledWith({ assistant: { finished: false } });
    act(() => switchFor("notify-desktop")?.click());
    expect(on.onDevice).toHaveBeenLastCalledWith(false);
    act(() =>
      byLabel("Remove jane@example.com")?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    expect(on.onResetSender).toHaveBeenLastCalledWith("jane@example.com");
    act(() =>
      byLabel("Stop notifying about Offsite plans")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      ),
    );
    expect(on.onUnwatch).toHaveBeenLastCalledWith("w1");
  });

  it("warns when smart mode has no agent and explains empty lists", () => {
    const smart: NotificationSettings = {
      ...DEFAULT_SERVER_SETTINGS.notifications,
      newMail: "smart",
    };
    render(form({ settings: smart, agentAvailable: false, senders: [], conversations: [] }));
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "No agent is signed in",
    );
    expect(container.textContent).toContain("No sender has its own setting");
    expect(container.textContent).toContain("No conversations with reply notifications");
  });

  it("disables the device switch where notifications are unsupported", () => {
    render(form({ device: { supported: false, enabled: false, blocked: false } }));
    expect(switchFor("notify-desktop")?.getAttribute("aria-disabled")).toBe("true");
    expect(container.textContent).toContain("This browser cannot show notifications");
  });
});

describe("NotifyMenuContent", () => {
  it("picks a sender preference and toggles reply notifications", () => {
    const onNotify = vi.fn();
    const onToggleWatch = vi.fn();
    render(
      <NotifyMenuContent
        who="Jane Doe"
        notify="never"
        watched={false}
        onNotify={onNotify}
        onToggleWatch={onToggleWatch}
      />,
    );
    expect(container.textContent).toContain("Notify me about mail from Jane Doe");
    const items = [...container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(items).toHaveLength(3);
    expect(
      items.find((item) => item.getAttribute("aria-checked") === "true")?.textContent,
    ).toContain("Never");
    act(() => items.find((item) => item.textContent?.startsWith("Always"))?.click());
    expect(onNotify).toHaveBeenCalledWith("always");
    const watch = container.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]');
    expect(watch?.textContent).toContain("Notify me about replies");
    expect(watch?.getAttribute("aria-checked")).toBe("false");
    act(() => watch?.click());
    expect(onToggleWatch).toHaveBeenCalledOnce();
  });
});

describe("Destinations notification picker", () => {
  it("changes a sender's notification preference", () => {
    const onSetNotify = vi.fn();
    const summary: DestinationSummary = {
      imbox: { senders: 1, unread: 0 },
      feed: { senders: 0, unread: 0 },
      paperTrail: { senders: 0, unread: 0 },
      proposals: 0,
      unsuggested: 0,
    };
    render(
      <DestinationsForm
        summary={summary}
        list={{ total: 1, senders: [sender({ address: "news@example.org", name: "Weekly News" })] }}
        query=""
        filter={null}
        screenerOn={false}
        canSuggest={false}
        busy={false}
        error={null}
        onQuery={vi.fn()}
        onFilter={vi.fn()}
        onSuggest={vi.fn()}
        onApplyAll={vi.fn()}
        onSetDestination={vi.fn()}
        onSetNotify={onSetNotify}
        onDecide={vi.fn()}
      />,
    );
    const select = container.querySelector<HTMLSelectElement>(
      '[aria-label="Notifications for news@example.org"]',
    );
    expect(select?.value).toBe("default");
    act(() => {
      if (select === null) return;
      select.value = "always";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onSetNotify).toHaveBeenCalledWith("news@example.org", "always");
  });
});

describe("device notification switch", () => {
  afterEach(() => {
    window.localStorage.clear();
    Reflect.deleteProperty(window, "Notification");
    vi.resetModules();
  });

  const withPermission = (permission: NotificationPermission) =>
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: { permission },
    });

  it("keeps a choice made with the sidebar bell before Settings existed", async () => {
    window.localStorage.setItem("kinglet.notifications", "on");
    withPermission("granted");
    vi.resetModules();
    const state = await import("../src/state/notifications.ts");
    expect(state.notificationsSupported).toBe(true);
    expect(state.storedEnabled()).toBe(true);
    state.storeNotificationsEnabled(false);
    expect(window.localStorage.getItem("kinglet.notifications")).toBe("off");
    expect(state.storedEnabled()).toBe(false);
  });

  it("stays off when the browser no longer grants permission", async () => {
    window.localStorage.setItem("kinglet.notifications", "on");
    withPermission("denied");
    vi.resetModules();
    const state = await import("../src/state/notifications.ts");
    expect(state.storedEnabled()).toBe(false);
  });
});
