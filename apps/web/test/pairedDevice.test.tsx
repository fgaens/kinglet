import { RegistryProvider } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  type Account,
  type AccountId,
  type DeviceSession,
  type Environment,
  type IsoDateTime,
  type MailboxId,
  type MessageDetail,
  type MessageId,
} from "@kinglet/contracts";
import type { Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageBody, Reader, Toolbar } from "../src/components/mail/Reader.tsx";
import {
  AboutSection,
  licenseUrl,
  repositoryUrl,
} from "../src/components/settings/AboutSection.tsx";
import { DeviceAccounts } from "../src/components/settings/AccountsSection.tsx";
import { AgentAccessSection } from "../src/components/settings/AgentAccessSection.tsx";
import { AppearanceSection } from "../src/components/settings/AppearanceSection.tsx";
import { AssistantSection } from "../src/components/settings/AssistantSection.tsx";
import { NotificationsForm } from "../src/components/settings/NotificationsSection.tsx";
import { ScreenerSettingsForm } from "../src/components/settings/ScreenerSection.tsx";
import { ASSISTANT_NOT_ALLOWED_TEXT } from "../src/hooks/useDevice.ts";
import type { MessageActions } from "../src/hooks/useMessageActions.ts";
import { deviceSessionAtom } from "../src/state/devices.ts";
import { environmentAtom } from "../src/state/environment.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

const session = (permissions: DeviceSession["device"]["permissions"]): DeviceSession => ({
  device: {
    id: "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceSession["device"]["id"],
    name: "Jane's MacBook Air",
    permissions,
  },
  environment: { id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04", name: "Home Mac" },
  renew: false,
});

const at = "2026-12-19T09:00:00.000Z" as IsoDateTime;

const environment: Environment = {
  description: {
    id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04",
    name: "Home Mac",
    version: "0.1.0",
    runMode: "background",
    os: "darwin",
    arch: "arm64",
    startedAt: at,
  },
  health: {
    status: "ok",
    accounts: [],
    agents: [],
    autoTriage: false,
    automation: { state: { _tag: "idle" }, lastTriageAt: null },
    delivery: {
      pending: 0,
      sorting: 0,
      lastProcessedAt: null,
      week: { arrivals: 0, waited: 0, byDeadline: 0, movedAfterAlert: 0, medianSeconds: null },
    },
  },
};

const onDevice = (
  element: ReactNode,
  permissions: DeviceSession["device"]["permissions"] = ["mail"],
) => {
  const values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [
    [deviceSessionAtom, session(permissions)],
    [environmentAtom, environment],
  ];
  act(() => root.render(<RegistryProvider initialValues={values}>{element}</RegistryProvider>));
};

const render = (element: ReactNode) => act(() => root.render(element));

const text = () => container.textContent ?? "";

const buttons = () => [...container.querySelectorAll("button")].map((b) => b.textContent ?? "");

describe("About on a paired device", () => {
  it("shows the host's version and the links, and no data folder", () => {
    onDevice(<AboutSection />);
    expect(text()).toContain("0.1.0");
    expect(text()).not.toContain("Data folder");
    expect(container.querySelector("[aria-label='Copy data folder path']")).toBeNull();
    const links = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual([repositoryUrl, licenseUrl]);
  });
});

describe("settings managed on the host", () => {
  it("replaces the Assistant section with a note and no rules editor", () => {
    onDevice(<AssistantSection />, ["mail", "assistant"]);
    expect(text()).toBe("Managed on Home Mac");
    expect(container.querySelector("button, input, textarea")).toBeNull();
  });

  it("replaces External agents with a note", () => {
    onDevice(<AgentAccessSection />);
    expect(text()).toBe("Managed on Home Mac");
    expect(container.querySelector("button, input")).toBeNull();
  });

  it("lists the accounts without changing them", () => {
    const endpoint = { host: "imap.example.com", port: 993, security: "tls" } as const;
    const account: Account = {
      id: "a1" as AccountId,
      provider: "imap",
      preset: "icloud",
      email: "jane@example.com",
      displayName: "Jane Doe",
      signature: "",
      color: null,
      config: { imap: endpoint, smtp: endpoint, username: "jane@example.com" },
      auth: { _tag: "password" },
      syncStatus: { _tag: "idle", lastSyncedAt: at },
      createdAt: at,
    };
    const onSyncNow = vi.fn();
    render(
      <DeviceAccounts managedOn="Managed on Home Mac" accounts={[account]} onSyncNow={onSyncNow} />,
    );
    expect(text()).toContain("Managed on Home Mac");
    expect(text()).toContain("jane@example.com");
    expect(buttons()).toEqual(["Sync now"]);
    act(() => container.querySelector<HTMLButtonElement>("button")?.click());
    expect(onSyncNow).toHaveBeenCalledWith(account);
  });

  it("keeps the browser notification switch and replaces the host's notification settings", () => {
    render(
      <NotificationsForm
        device={{ supported: true, enabled: false, blocked: false }}
        settings={DEFAULT_SERVER_SETTINGS.notifications}
        senders={[]}
        conversations={[]}
        accounts={[]}
        agentAvailable={false}
        saving={false}
        error={null}
        managedOn="Managed on Home Mac"
        onDevice={vi.fn()}
        onChange={vi.fn()}
        onResetSender={vi.fn()}
        onUnwatch={vi.fn()}
      />,
    );
    expect(container.querySelector("#notify-desktop")).not.toBeNull();
    expect(container.querySelector("input[type='radio']")).toBeNull();
    expect(container.querySelector("[id^='notify-assistant-']")).toBeNull();
    expect(text()).toContain("Managed on Home Mac");
    expect(text()).toContain("Senders");
  });

  it("replaces the Screener switches with a note", () => {
    render(
      <ScreenerSettingsForm
        settings={DEFAULT_SERVER_SETTINGS.screener}
        summary={null}
        saving={false}
        error={null}
        managedOn="Managed on Home Mac"
        onChange={vi.fn()}
      />,
    );
    expect(container.querySelector("[role='switch']")).toBeNull();
    expect(text()).toContain("Managed on Home Mac");
  });

  it("keeps the appearance editable on the device", () => {
    onDevice(<AppearanceSection />);
    expect(text()).toContain("Dark");
    expect(text()).not.toContain("Managed on");
  });
});

describe("a device without the assistant", () => {
  const detail: MessageDetail = {
    summary: {
      id: "m1" as MessageId,
      accountId: "a1" as AccountId,
      mailboxId: "b1" as MailboxId,
      subject: "Lunch on Friday?",
      from: [{ name: "John Doe", address: "john@example.com" }],
      to: [{ name: "Jane Doe", address: "jane@example.com" }],
      cc: [],
      date: at,
      flags: { seen: true, flagged: false, answered: false, draft: false },
      hasAttachments: false,
      snippet: "",
      size: 1,
    },
    messageIdHeader: "<lunch@example.com>",
    inReplyTo: null,
    references: [],
    replyTo: [],
    text: "Shall we meet at noon?",
    html: null,
    attachments: [],
    unsubscribe: null,
  };

  const actions = {
    current: null,
    muted: false,
    inReplyLater: false,
    readingAloud: false,
    snoozedUntil: null,
    watched: false,
    senderNotify: "default",
    currentDestination: null,
    reply: vi.fn(),
    ask: null,
  } as unknown as MessageActions;

  it("offers no control to ask the assistant and says the host can allow it", () => {
    onDevice(
      <>
        <Toolbar actions={actions} onAsk={null} />
        <MessageBody
          onSender={() => {}}
          messageId={detail.summary.id}
          detail={detail}
          onReviewDraft={vi.fn()}
        />
      </>,
    );
    const labels = [...container.querySelectorAll("button")].map(
      (button) => `${button.getAttribute("aria-label") ?? ""} ${button.textContent ?? ""}`,
    );
    expect(labels.some((label) => /assistant|draft/i.test(label))).toBe(false);
    expect(text()).toContain("Shall we meet at noon?");
    expect(text()).toContain(ASSISTANT_NOT_ALLOWED_TEXT);
  });

  it("offers no Ask the assistant button without a message", () => {
    onDevice(<Reader actions={actions} onBack={vi.fn()} onAsk={null} />);
    expect(text()).toContain("Select a message to read it.");
    expect(container.querySelector("button")).toBeNull();
  });
});
