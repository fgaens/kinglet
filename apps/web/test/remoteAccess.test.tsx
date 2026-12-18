import type { IsoDateTime, RemoteAccess } from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FUNNEL_TEXT,
  MOVED_TEXT,
  RemoteAccessContent,
} from "../src/components/settings/RemoteAccessBlock.tsx";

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

const at = "2026-12-18T11:58:00.000Z" as IsoDateTime;
const url = "https://home-mac.tailnet-example.ts.net";

const remote = (overrides: Partial<RemoteAccess> = {}): RemoteAccess => ({
  setting: null,
  unavailable: null,
  listener: { _tag: "released" },
  route: { _tag: "unchecked" },
  funnelSeenAt: null,
  moved: false,
  ...overrides,
});

const on = (overrides: Partial<RemoteAccess> = {}) =>
  remote({
    setting: { url, port: 4871, enabled: true },
    listener: { _tag: "listening" },
    ...overrides,
  });

const handlers = () => ({
  onTurnOn: vi.fn(),
  onTurnOff: vi.fn(),
  onRemove: vi.fn(),
  onCheck: vi.fn(),
  onDismissMoved: vi.fn(),
});

const block = (
  value: RemoteAccess | null,
  actions = handlers(),
  extra: { readonly error?: string | null; readonly checking?: boolean } = {},
) => (
  <RemoteAccessContent
    remote={value}
    busy={false}
    checking={extra.checking ?? false}
    error={extra.error ?? null}
    {...actions}
  />
);

const toggle = () =>
  container.querySelector<HTMLElement>('[role="switch"][aria-labelledby="remote-access-label"]')!;

const field = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!;

const type = (id: string, text: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(field(id), text);
    field(id).dispatchEvent(new Event("input", { bubbles: true }));
  });

const button = (label: string) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent === label);

const text = () => container.textContent ?? "";

describe("Remote access block", () => {
  it("is off by default with port 4871", () => {
    render(block(remote()));
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(field("remote-access-port").value).toBe("4871");
    expect(field("remote-access-url").value).toBe("");
    expect(text()).not.toContain("tailscale serve");
  });

  it("turns on with the address and port", () => {
    const actions = handlers();
    render(block(remote(), actions));
    type("remote-access-url", ` ${url}/ `);
    act(() => toggle().click());
    expect(actions.onTurnOn).toHaveBeenCalledWith(url, 4871);
  });

  it("shows the command for port 4871 and the route state once on", () => {
    render(block(on()));
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(text()).toContain("tailscale serve --bg --https=443 http://127.0.0.1:4871");
    expect(text()).toContain("The route has not been checked yet.");
    expect(field("remote-access-url").disabled).toBe(true);
    expect(container.querySelector('button[aria-label^="Copy"]')).not.toBeNull();
  });

  it("forwards HTTPS port 8443 for an address on :8443", () => {
    render(block(on({ setting: { url: `${url}:8443`, port: 4871, enabled: true } })));
    expect(text()).toContain("tailscale serve --bg --https=8443 http://127.0.0.1:4871");
  });

  it("refuses plain HTTP before asking the host", () => {
    const actions = handlers();
    render(block(remote(), actions));
    type("remote-access-url", "http://home-mac.tailnet-example.ts.net");
    act(() => toggle().click());
    expect(actions.onTurnOn).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "The address must use HTTPS.",
    );
  });

  it("refuses a port out of range", () => {
    const actions = handlers();
    render(block(remote(), actions));
    type("remote-access-url", url);
    type("remote-access-port", "70000");
    act(() => toggle().click());
    expect(actions.onTurnOn).not.toHaveBeenCalled();
    expect(text()).toContain("Use a port between 1 and 65535.");
  });

  it("says the route is not reachable yet and keeps the command", () => {
    const actions = handlers();
    render(
      block(
        on({
          route: {
            _tag: "unreachable",
            checkedAt: at,
            message: "The address answered 403.",
          },
        }),
        actions,
      ),
    );
    expect(text()).toContain("The route is not reachable yet.");
    expect(text()).toContain("The address answered 403.");
    expect(text()).toContain("tailscale serve --bg --https=443 http://127.0.0.1:4871");
    act(() => button("Check again")?.click());
    expect(actions.onCheck).toHaveBeenCalledOnce();
  });

  it("reports a reachable route", () => {
    render(block(on({ route: { _tag: "reachable", checkedAt: at } })));
    expect(text()).toContain("The address reaches this host.");
  });

  it("says Funnel is on and that public requests are refused", () => {
    render(block(on({ funnelSeenAt: at })));
    expect(text()).toContain(FUNNEL_TEXT);
    expect(FUNNEL_TEXT).toContain("Funnel is on");
    expect(FUNNEL_TEXT).toContain("refuses requests from the public internet");
  });

  it("reports a taken port", () => {
    render(block(on({ listener: { _tag: "portInUse" } })));
    expect(text()).toContain("Port 4871 is in use by another program.");
  });

  it("shows the command that removes the forwarding once switched off", () => {
    const actions = handlers();
    render(block(on(), actions));
    act(() => toggle().click());
    expect(actions.onTurnOff).toHaveBeenCalledOnce();
    render(block(remote({ setting: { url, port: 4871, enabled: false } }), actions));
    expect(text()).toContain("tailscale serve --https=443 off");
    expect(text()).not.toContain("--bg");
    act(() => button("Remove remote access")?.click());
    expect(actions.onRemove).toHaveBeenCalledOnce();
  });

  it("says once that the profile moved", () => {
    const actions = handlers();
    render(block(remote({ moved: true }), actions));
    expect(text()).toContain(MOVED_TEXT);
    act(() => button("OK")?.click());
    expect(actions.onDismissMoved).toHaveBeenCalledOnce();
    render(block(remote(), actions));
    expect(text()).not.toContain(MOVED_TEXT);
  });

  it.each([
    ["exposed", "needs a loopback-only server"],
    ["noInstance", "hardware identifier could not be read"],
  ] as const)("cannot be turned on when %s", (unavailable, message) => {
    render(block(remote({ unavailable })));
    expect(text()).toContain(message);
    expect(toggle().hasAttribute("data-disabled")).toBe(true);
  });

  it("shows a refusal from the host", () => {
    render(block(remote(), handlers(), { error: "Could not save remote access: disk full" }));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not save remote access: disk full",
    );
  });

  it("wraps instead of scrolling sideways at phone width", () => {
    render(
      block(
        on({
          setting: { url: `${url}:8443`, port: 4871, enabled: true },
          funnelSeenAt: at,
          route: { _tag: "unreachable", checkedAt: at, message: "The address answered 403." },
        }),
      ),
    );
    expect(field("remote-access-url").className).toContain("w-full");
    expect(field("remote-access-url").className).toContain("min-w-0");
    for (const element of container.querySelectorAll("*")) {
      if (element.closest('[role="switch"]') !== null) continue;
      expect(element.getAttribute("class") ?? "").not.toMatch(/(^|\s)(min-)?w-(\[|[1-9])/);
    }
    for (const command of container.querySelectorAll("pre")) {
      expect(command.className).toContain("break-all");
      expect(command.className).toContain("whitespace-pre-wrap");
    }
  });
});
