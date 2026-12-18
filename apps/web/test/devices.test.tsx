import type {
  Device,
  DeviceId,
  DeviceSession,
  IsoDateTime,
  PairingMatch,
  PairingRequestId,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DevicesContent,
  LinkDevicePanel,
  REVOKE_TEXT,
  sinceLabel,
  ThisDevice,
} from "../src/components/settings/DevicesBlock.tsx";
import type { PairingView } from "../src/state/devices.ts";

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

const render = (element: ReactNode) => act(() => root.render(element));

const now = new Date("2026-12-19T12:00:00.000Z");
const at = (iso: string) => iso as IsoDateTime;
const safari =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";

const device = (overrides: Partial<Device> = {}): Device => ({
  id: "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceId,
  name: "Jane's MacBook Air",
  permissions: ["mail"],
  userAgent: safari,
  login: null,
  pairedAt: at("2026-12-19T11:59:40.000Z"),
  collectedAt: at("2026-12-19T11:59:45.000Z"),
  lastUsedAt: at("2026-12-19T11:59:45.000Z"),
  ...overrides,
});

const match: PairingMatch = {
  requestId: "a3e5c7d9-1b2f-4a6c-8e0d-2f4b6d8a0c1e" as PairingRequestId,
  name: "Jane's MacBook Air",
  userAgent: safari,
  login: "jane@example.com",
  address: "100.64.0.7",
  requestedAt: at("2026-12-19T11:59:00.000Z"),
};

const open: PairingView = {
  _tag: "open",
  closesAt: at("2026-12-19T12:04:30.000Z"),
  attemptsLeft: 5,
};

const text = () => container.textContent ?? "";

const button = (label: string) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent === label);

const list = (
  devices: ReadonlyArray<Device> | null,
  extra: Partial<Parameters<typeof DevicesContent>[0]> = {},
) => {
  const actions = { onLink: vi.fn(), onAssistant: vi.fn(), onRevoke: vi.fn() };
  render(
    <DevicesContent
      devices={devices}
      now={now}
      busy={false}
      error={null}
      linkProblem={null}
      {...actions}
      {...extra}
    />,
  );
  return actions;
};

const panel = (view: PairingView, extra: Partial<Parameters<typeof LinkDevicePanel>[0]> = {}) => {
  const actions = { onFind: vi.fn(), onApprove: vi.fn(), onDeny: vi.fn() };
  render(
    <LinkDevicePanel
      view={view}
      now={now}
      match={null}
      busy={false}
      error={null}
      {...actions}
      {...extra}
    />,
  );
  return actions;
};

const typeCode = (code: string) =>
  act(() => {
    const input = container.querySelector<HTMLInputElement>("#link-code")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, code);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("Devices block", () => {
  it("says that no device is linked", () => {
    list([]);
    expect(text()).toContain("No device is linked.");
    expect(button("Link a device")?.disabled).toBe(false);
  });

  it("lists a device with its permissions, pairing time and last use", () => {
    list([device()]);
    const row = container.querySelector("li")!;
    expect(row.textContent).toContain("Jane's MacBook Air");
    expect(row.textContent).toContain("Mail · paired just now · last used just now");
    list([
      device({
        permissions: ["mail", "assistant"],
        pairedAt: at("2026-12-16T12:00:00.000Z"),
        collectedAt: at("2026-12-16T12:00:00.000Z"),
        lastUsedAt: at("2026-12-19T10:30:00.000Z"),
      }),
    ]);
    expect(container.querySelector("li")?.textContent).toContain(
      "Mail, Assistant · paired 3 d ago · last used 1 h 30 min ago",
    );
  });

  it("shows an approved device that has not connected yet", () => {
    list([device({ collectedAt: null, lastUsedAt: null })]);
    expect(text()).toContain("Mail · waiting to connect · last used never");
  });

  it("offers the assistant switch and Revoke for each device", () => {
    const actions = list([device()]);
    const toggle = container.querySelector<HTMLElement>('li [role="switch"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    act(() => toggle.click());
    expect(actions.onAssistant).toHaveBeenCalledWith(device().id, true);
    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Revoke Jane\'s MacBook Air"]')
        ?.click(),
    );
    expect(actions.onRevoke).toHaveBeenCalledWith(device());
  });

  it("opens Link a device", () => {
    const actions = list([]);
    act(() => button("Link a device")?.click());
    expect(actions.onLink).toHaveBeenCalled();
  });

  it("keeps Link a device off while remote access is off", () => {
    list([], { linkProblem: "Turn on remote access to link a device." });
    expect(button("Link a device")?.disabled).toBe(true);
    expect(text()).toContain("Turn on remote access to link a device.");
  });

  it("warns that revoking cannot remove what the device already received", () => {
    expect(REVOKE_TEXT).toContain("cannot remove what the device already downloaded or showed");
  });

  it("labels recent times as just now", () => {
    expect(sinceLabel("2026-12-19T11:59:30.000Z", now)).toBe("just now");
    expect(sinceLabel("2026-12-19T11:55:00.000Z", now)).toBe("5 min ago");
    expect(sinceLabel(null, now)).toBe("never");
  });

  it("wraps instead of scrolling sideways at phone width", () => {
    list([device({ name: "Jane's MacBook Air with a rather long name for a phone" })]);
    for (const element of container.querySelectorAll("*")) {
      if (element.closest('[role="switch"]') !== null) continue;
      expect(element.getAttribute("class") ?? "").not.toMatch(/(^|\s)(min-)?w-(\[|[1-9])/);
    }
    expect(container.querySelector("li")?.className).toContain("flex-wrap");
    panel(open, { match });
    for (const element of container.querySelectorAll("*")) {
      if (element.closest('[role="switch"]') !== null) continue;
      expect(element.getAttribute("class") ?? "").not.toMatch(/(^|\s)(min-)?w-(\[|[1-9])/);
    }
  });
});

describe("Link a device dialog", () => {
  it("shows how long pairing stays open and asks for the code", () => {
    const actions = panel(open);
    expect(text()).toContain("stays open for 4:30");
    expect(button("Continue")?.disabled).toBe(true);
    typeCode("48 29-13");
    expect(container.querySelector<HTMLInputElement>("#link-code")?.value).toBe("482913");
    act(() => container.querySelector("form")?.requestSubmit());
    expect(actions.onFind).toHaveBeenCalledWith("482913");
  });

  it("says the code does not match and how many attempts remain", () => {
    panel({ ...open, attemptsLeft: 4 }, { error: "The code does not match. 4 attempts left." });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "The code does not match. 4 attempts left.",
    );
  });

  it("shows the request's details before confirming, with the assistant off", () => {
    const actions = panel(open, { match });
    expect(text()).toContain("Jane's MacBook Air");
    expect(text()).toContain("Safari on macOS");
    expect(text()).toContain("jane@example.com");
    expect(text()).toContain("100.64.0.7");
    const toggle = container.querySelector<HTMLElement>(
      '[role="switch"][aria-labelledby="link-assistant-label"]',
    )!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    act(() => button("Confirm")?.click());
    expect(actions.onApprove).toHaveBeenCalledWith(false);
  });

  it("grants the assistant when the user switches it on", () => {
    const actions = panel(open, { match });
    act(() =>
      container
        .querySelector<HTMLElement>('[role="switch"][aria-labelledby="link-assistant-label"]')
        ?.click(),
    );
    act(() => button("Confirm")?.click());
    expect(actions.onApprove).toHaveBeenCalledWith(true);
  });

  it("leaves out the login and address when the route sent none", () => {
    panel(open, { match: { ...match, login: null, address: null } });
    expect(text()).not.toContain("Tailnet login");
    expect(text()).not.toContain("Address");
  });

  it("denies the request", () => {
    const actions = panel(open, { match });
    act(() => button("Deny")?.click());
    expect(actions.onDeny).toHaveBeenCalled();
  });

  it.each([
    ["timeout", "closed after 5 minutes"],
    ["attempts", "closed after 5 wrong codes"],
    ["replaced", "opened again in another window"],
  ] as const)("says why pairing closed: %s", (reason, message) => {
    panel({ _tag: "closed", reason });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(container.querySelector("#link-code")).toBeNull();
  });

  it("shows why pairing could not open", () => {
    panel({ _tag: "failed", message: "Turn on remote access before linking a device." });
    expect(text()).toContain("Turn on remote access before linking a device.");
  });
});

describe("Devices block on a paired device", () => {
  const session: DeviceSession = {
    device: { id: device().id, name: "Jane's MacBook Air", permissions: ["mail"] },
    environment: { id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04", name: "Home Mac" },
    renew: false,
  };

  it("shows only this device with Sign out and no Link a device", () => {
    const onSignOut = vi.fn();
    render(<ThisDevice session={session} busy={false} error={null} onSignOut={onSignOut} />);
    expect(text()).toContain("Jane's MacBook Air");
    expect(text()).toContain("This device · Mail");
    expect(button("Link a device")).toBeUndefined();
    expect(button("Revoke")).toBeUndefined();
    act(() => button("Sign out")?.click());
    expect(onSignOut).toHaveBeenCalled();
  });
});
