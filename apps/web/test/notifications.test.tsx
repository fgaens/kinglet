import { RegistryProvider, useAtomValue } from "@effect/atom-react";
import type {
  Account,
  AccountId,
  ConversationId,
  DestinationSummary,
  DeviceSession,
  IsoDateTime,
  MailboxId,
  MessageId,
  MessageLocation,
  NotificationSettings,
  SenderInfo,
  ThreadId,
  WatchedConversation,
} from "@kinglet/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@kinglet/contracts";
import { Exit } from "effect";
import { AsyncResult, type Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotifyMenuContent } from "../src/components/mail/NotifyMenu.tsx";
import { DestinationsForm } from "../src/components/settings/DestinationsSection.tsx";
import { NotificationsForm } from "../src/components/settings/NotificationsSection.tsx";
import {
  GONE_TEXT,
  openLocated,
  useDesktopNotifications,
} from "../src/hooks/useDesktopNotifications.ts";
import { deviceSessionAtom } from "../src/state/devices.ts";
import { noticeAtom, selectedMessageIdAtom, selectedScopeAtom } from "../src/state/mail.ts";
import {
  emitAppNotification,
  notificationEventsAtom,
  notificationsEnabledAtom,
} from "../src/state/notifications.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const locating = vi.hoisted(() => ({
  answer: null as unknown,
  calls: [] as Array<unknown>,
}));

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const { Effect } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return {
    ...original,
    locateMessageAtom: Atom.fn((arg: unknown) =>
      Effect.sync(() => {
        locating.calls.push(arg);
        return locating.answer;
      }),
    ),
  };
});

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

  it("hides the device switch in the Home Screen app and keeps the shared settings", () => {
    render(form({ device: { offered: false, supported: false, enabled: false, blocked: false } }));
    expect(switchFor("notify-desktop")).toBeNull();
    expect(container.textContent).not.toContain("Desktop notifications");
    expect(container.textContent).not.toContain("This device");
    expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(3);
    expect(byLabel("jane@example.com")?.textContent).toContain("Always");
    expect(byLabel("Offsite plans")?.textContent).toContain("jane@example.com");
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
    Reflect.deleteProperty(navigator, "standalone");
    Reflect.deleteProperty(navigator, "maxTouchPoints");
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

  it("is not offered on iPhone and iPad, where only push can notify", async () => {
    window.localStorage.setItem("kinglet.notifications", "on");
    withPermission("granted");
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
    vi.resetModules();
    const state = await import("../src/state/notifications.ts");
    const { NotificationToggle } = await import("../src/components/shell/NotificationToggle.tsx");
    expect(state.notificationsOffered).toBe(false);
    expect(state.notificationsSupported).toBe(false);
    expect(state.storedEnabled()).toBe(false);
    render(
      <RegistryProvider>
        <NotificationToggle />
      </RegistryProvider>,
    );
    expect(container.querySelector("button")).toBeNull();
  });

  it("is still offered in Safari on a Mac", async () => {
    withPermission("granted");
    Object.defineProperty(navigator, "standalone", { configurable: true, value: false });
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 0 });
    vi.resetModules();
    const state = await import("../src/state/notifications.ts");
    const { NotificationToggle } = await import("../src/components/shell/NotificationToggle.tsx");
    expect(state.notificationsOffered).toBe(true);
    expect(state.notificationsSupported).toBe(true);
    render(
      <RegistryProvider>
        <NotificationToggle />
      </RegistryProvider>,
    );
    expect(container.querySelector('[aria-label="Turn on notifications"]')).not.toBeNull();
  });

  it("stays off when the browser no longer grants permission", async () => {
    window.localStorage.setItem("kinglet.notifications", "on");
    withPermission("denied");
    vi.resetModules();
    const state = await import("../src/state/notifications.ts");
    expect(state.storedEnabled()).toBe(false);
  });
});

describe("opening a new-mail notification", () => {
  const requested = "m-news" as MessageId;
  const archive = "archive-1" as MailboxId;
  const moved = "m-news-archived" as MessageId;

  const handlers = () => ({ setScope: vi.fn(), setMessage: vi.fn(), note: vi.fn() });

  it("opens a message that is still there without a note", () => {
    const on = handlers();
    openLocated(requested, Exit.succeed({ _tag: "found", messageId: requested }), on);
    expect(on.setMessage).toHaveBeenCalledWith(requested);
    expect(on.setScope).not.toHaveBeenCalled();
    expect(on.note).not.toHaveBeenCalled();
  });

  it("opens a message a rule moved in its folder and names the rule", () => {
    const on = handlers();
    openLocated(
      requested,
      Exit.succeed({
        _tag: "moved",
        messageId: moved,
        mailboxId: archive,
        mailboxName: "Archive",
        by: "Newsletters",
      }),
      on,
    );
    expect(on.setScope).toHaveBeenCalledWith({ _tag: "mailbox", mailboxId: archive });
    expect(on.setMessage).toHaveBeenCalledWith(moved);
    expect(on.note).toHaveBeenCalledWith("Moved to Archive by Newsletters");
  });

  it("names no rule when the user moved the message", () => {
    const on = handlers();
    openLocated(
      requested,
      Exit.succeed({
        _tag: "moved",
        messageId: moved,
        mailboxId: archive,
        mailboxName: "Archive",
        by: null,
      }),
      on,
    );
    expect(on.note).toHaveBeenCalledWith("Moved to Archive");
  });

  it("says when the message is gone and opens nothing", () => {
    const on = handlers();
    openLocated(requested, Exit.succeed({ _tag: "gone" }), on);
    expect(on.setMessage).not.toHaveBeenCalled();
    expect(on.note).toHaveBeenCalledWith(GONE_TEXT);
    expect(GONE_TEXT).toBe("This message is no longer in Kinglet");
  });

  it("falls back to the message it announced when the host cannot be asked", () => {
    const on = handlers();
    openLocated(requested, Exit.fail("offline"), on);
    expect(on.setMessage).toHaveBeenCalledWith(requested);
    expect(on.note).not.toHaveBeenCalled();
  });
});

describe("new-mail notification clicks on a paired device without the assistant", () => {
  const shown: Array<{
    readonly title: string;
    readonly click: () => void;
  }> = [];

  class FakeNotification {
    static permission = "granted";
    readonly title: string;
    private onClick: () => void = () => undefined;
    constructor(title: string) {
      this.title = title;
      shown.push({ title, click: () => this.onClick() });
    }
    addEventListener(type: string, listener: () => void) {
      if (type === "click") this.onClick = listener;
    }
    close() {
      return undefined;
    }
  }

  beforeEach(() => {
    shown.length = 0;
    locating.calls.length = 0;
    Object.defineProperty(window, "Notification", { configurable: true, value: FakeNotification });
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    vi.spyOn(window, "focus").mockImplementation(() => undefined);
  });

  afterEach(() => {
    Reflect.deleteProperty(window, "Notification");
    vi.restoreAllMocks();
  });

  const session: DeviceSession = {
    device: {
      id: "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceSession["device"]["id"],
      name: "Jane's MacBook Air",
      permissions: ["mail"],
    },
    environment: { id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04", name: "Home Mac" },
    renew: false,
  };

  function Opened() {
    useDesktopNotifications();
    const scope = useAtomValue(selectedScopeAtom);
    const messageId = useAtomValue(selectedMessageIdAtom);
    const notice = useAtomValue(noticeAtom);
    return <output>{JSON.stringify({ scope, messageId, notice: notice?.text ?? null })}</output>;
  }

  const opened = () =>
    JSON.parse(container.querySelector("output")?.textContent ?? "{}") as {
      readonly scope: unknown;
      readonly messageId: string | null;
      readonly notice: string | null;
    };

  it("finds the message through the host and says which rule moved it", async () => {
    const location: MessageLocation = {
      _tag: "moved",
      messageId: "m-news-archived" as MessageId,
      mailboxId: "archive-1" as MailboxId,
      mailboxName: "Archive",
      by: "Newsletters",
    };
    locating.answer = location;
    const values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [
      [deviceSessionAtom, session],
      [notificationsEnabledAtom, true],
      [notificationEventsAtom, AsyncResult.success(undefined)],
    ];
    render(
      <RegistryProvider initialValues={values}>
        <Opened />
      </RegistryProvider>,
    );
    act(() =>
      emitAppNotification({
        _tag: "NewMail",
        messages: [
          {
            messageId: "m-news" as MessageId,
            accountId: "a1" as AccountId,
            from: "Weekly News",
            subject: "This week in news",
            reason: null,
          },
        ],
      }),
    );
    act(() =>
      emitAppNotification({
        _tag: "ThreadAttention",
        threadId: "t1" as ThreadId,
        title: "Newsletters",
        provider: "claude",
        reason: "finished",
        message: null,
      }),
    );
    expect(shown.map((entry) => entry.title)).toEqual(["Weekly News"]);
    await act(async () => {
      shown[0]?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(locating.calls).toEqual([{ payload: { messageId: "m-news" } }]);
    expect(opened()).toEqual({
      scope: { _tag: "mailbox", mailboxId: "archive-1" },
      messageId: "m-news-archived",
      notice: "Moved to Archive by Newsletters",
    });
  });
});

describe("withdrawn new-mail notifications", () => {
  const shown: Array<FakeNotification> = [];

  class FakeNotification {
    static permission = "granted";
    readonly title: string;
    readonly tag: string;
    closed = 0;
    private readonly listeners = new Map<string, Array<() => void>>();
    constructor(title: string, options: { readonly tag: string }) {
      this.title = title;
      this.tag = options.tag;
      shown.push(this);
    }
    addEventListener(type: string, listener: () => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }
    dispatch(type: string) {
      for (const listener of this.listeners.get(type) ?? []) listener();
    }
    close() {
      this.closed += 1;
      this.dispatch("close");
    }
  }

  beforeEach(() => {
    shown.length = 0;
    locating.calls.length = 0;
    locating.answer = { _tag: "found", messageId: "m-lunch" };
    Object.defineProperty(window, "Notification", { configurable: true, value: FakeNotification });
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    vi.spyOn(window, "focus").mockImplementation(() => undefined);
  });

  afterEach(() => {
    Reflect.deleteProperty(window, "Notification");
    vi.restoreAllMocks();
  });

  function Shown() {
    useDesktopNotifications();
    return null;
  }

  const mount = () =>
    render(
      <RegistryProvider
        initialValues={[
          [notificationsEnabledAtom, true],
          [notificationEventsAtom, AsyncResult.success(undefined)],
        ]}
      >
        <Shown />
      </RegistryProvider>,
    );

  const mail = (id: string, from: string, subject: string) => ({
    messageId: id as MessageId,
    accountId: "a1" as AccountId,
    from,
    subject,
    reason: null,
  });

  const withdraw = (...ids: ReadonlyArray<string>) =>
    act(() =>
      emitAppNotification({ _tag: "AlertWithdrawn", messageIds: ids.map((id) => id as MessageId) }),
    );

  it("closes the notification of a message a rule moved and keeps the others", () => {
    mount();
    act(() =>
      emitAppNotification({
        _tag: "NewMail",
        messages: [
          mail("m-news", "Weekly News", "This week in news"),
          mail("m-lunch", "Jane Doe", "Lunch on Friday?"),
        ],
      }),
    );
    expect(shown.map((entry) => entry.tag)).toEqual(["message:m-news", "message:m-lunch"]);
    withdraw("m-news");
    expect(shown.map((entry) => entry.closed)).toEqual([1, 0]);
    withdraw("m-news");
    expect(shown.map((entry) => entry.closed)).toEqual([1, 0]);
  });

  it("keeps a new-mail summary open when a rule moves one of its messages", () => {
    mount();
    act(() =>
      emitAppNotification({
        _tag: "NewMail",
        messages: [1, 2, 3, 4].map((n) => mail(`m${n}`, `Sender ${n}`, "Hello")),
      }),
    );
    expect(shown.map((entry) => entry.tag)).toEqual(["new-mail"]);
    withdraw("m2");
    expect(shown[0]?.closed).toBe(0);
  });

  it("no longer holds a notification the user clicked", async () => {
    mount();
    act(() =>
      emitAppNotification({
        _tag: "NewMail",
        messages: [mail("m-lunch", "Jane Doe", "Lunch on Friday?")],
      }),
    );
    await act(async () => {
      shown[0]?.dispatch("click");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(shown[0]?.closed).toBe(1);
    withdraw("m-lunch");
    expect(shown[0]?.closed).toBe(1);
  });
});
