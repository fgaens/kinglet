import { RegistryProvider, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DeviceSession, PairingState } from "@kinglet/contracts";
import { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DENIED_TEXT,
  EXPIRED_TEXT,
  LinkDeviceScreen,
  REPLACED_TEXT,
} from "../src/components/shell/LinkDeviceScreen.tsx";
import { RemoteRoot } from "../src/components/shell/RemoteRoot.tsx";
import { SignInNotice } from "../src/components/shell/SignInNotice.tsx";
import { connectionStateAtom, deviceSessionAtom, type ConnectionState } from "../src/rpc/client.ts";
import type { CollectAnswer, DeviceApi, Listener, PairingAnswer } from "../src/rpc/device.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const render = (element: ReactNode) =>
  act(() => root.render(<RegistryProvider>{element}</RegistryProvider>));

const session: DeviceSession = {
  device: {
    id: "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceSession["device"]["id"],
    name: "Jane's MacBook Air",
    permissions: ["mail"],
  },
  environment: { id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04", name: "Home Mac" },
  renew: false,
};

const fakeApi = (
  overrides: {
    readonly request?: PairingAnswer;
    readonly statuses?: ReadonlyArray<PairingState | null>;
    readonly collect?: CollectAnswer;
  } = {},
) => {
  const statuses = [...(overrides.statuses ?? ["pending"])];
  const api = {
    request: vi.fn<DeviceApi["request"]>(() =>
      Promise.resolve(
        overrides.request ?? { _tag: "ticket", ticket: { code: "482913", expiresIn: 300 } },
      ),
    ),
    status: vi.fn<DeviceApi["status"]>(() =>
      Promise.resolve(statuses.length > 1 ? (statuses.shift() ?? null) : (statuses[0] ?? null)),
    ),
    collect: vi.fn<DeviceApi["collect"]>(() =>
      Promise.resolve(overrides.collect ?? { _tag: "linked", session }),
    ),
    renew: vi.fn<DeviceApi["renew"]>(() => Promise.resolve({ ...session, renew: false })),
    signOut: vi.fn<DeviceApi["signOut"]>(() => Promise.resolve(true)),
  } satisfies DeviceApi;
  return api;
};

const text = () => container.textContent ?? "";

const field = () => container.querySelector<HTMLInputElement>("#link-device-name")!;

const button = (label: string) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent === label);

const type = (value: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });

const submit = async () => {
  await act(async () => {
    container.querySelector("form")?.requestSubmit();
    await Promise.resolve();
  });
};

const poll = async (ms = 2_000) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe("Link this device screen", () => {
  it("asks for a name defaulting to the browser and never mentions a sign-in link", () => {
    render(<LinkDeviceScreen api={fakeApi()} defaultName="Safari on macOS" onLinked={vi.fn()} />);
    expect(container.querySelector("h1")?.textContent).toBe("Link this device");
    expect(field().value).toBe("Safari on macOS");
    expect(text().toLowerCase()).not.toContain("sign-in");
    expect(text().toLowerCase()).not.toContain("sign in");
    expect(button("Request access")).toBeDefined();
  });

  it("shows the 6-digit code and says to type it on the host while waiting", async () => {
    const api = fakeApi();
    render(<LinkDeviceScreen api={api} defaultName="Safari on macOS" onLinked={vi.fn()} />);
    type("Jane's MacBook Air");
    await submit();
    expect(api.request).toHaveBeenCalledWith("Jane's MacBook Air");
    expect(text()).toContain("482913");
    expect(text()).toContain("type this code in Kinglet");
    expect(text()).toContain("5:00 left");
    await poll();
    expect(text()).toContain("4:58 left");
  });

  it("keeps the name and says to choose Link a device when pairing is not open", async () => {
    const api = fakeApi({
      request: {
        _tag: "refused",
        problem: {
          reason: "closed",
          message:
            "Pairing is not open on the host. On the host, open Settings → Environments and choose Link a device first.",
        },
      },
    });
    render(<LinkDeviceScreen api={api} defaultName="Safari on macOS" onLinked={vi.fn()} />);
    type("Jane's MacBook Air");
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "choose Link a device first",
    );
    expect(field().value).toBe("Jane's MacBook Air");
  });

  it("refuses a name with invisible characters before asking the host", async () => {
    const api = fakeApi();
    render(<LinkDeviceScreen api={api} defaultName="Safari on macOS" onLinked={vi.fn()} />);
    type("Jane's MacBook Air\u202e");
    await submit();
    expect(api.request).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("invisible");
  });

  it("collects the session once the host approves", async () => {
    const api = fakeApi({ statuses: ["pending", "approved"] });
    const onLinked = vi.fn();
    render(<LinkDeviceScreen api={api} defaultName="Safari on macOS" onLinked={onLinked} />);
    await submit();
    await poll();
    expect(api.collect).not.toHaveBeenCalled();
    await poll();
    expect(api.collect).toHaveBeenCalledTimes(1);
    expect(onLinked).toHaveBeenCalledWith(session);
  });

  it("says when the host denied the request and offers to try again", async () => {
    const api = fakeApi({ statuses: ["denied"] });
    render(<LinkDeviceScreen api={api} defaultName="Safari on macOS" onLinked={vi.fn()} />);
    await submit();
    await poll();
    expect(text()).toContain(DENIED_TEXT);
    act(() => button("Try again")?.click());
    expect(field().value).toBe("Safari on macOS");
  });

  it("says when the request expired", async () => {
    const api = fakeApi({ statuses: ["expired"] });
    render(<LinkDeviceScreen api={api} defaultName="Safari on macOS" onLinked={vi.fn()} />);
    await submit();
    await poll();
    expect(text()).toContain(EXPIRED_TEXT);
  });

  it("says the request expired when the session can no longer be collected", async () => {
    const api = fakeApi({
      statuses: ["approved"],
      collect: { _tag: "refused", problem: { reason: "expired", message: "Expired." } },
    });
    render(<LinkDeviceScreen api={api} defaultName="Safari on macOS" onLinked={vi.fn()} />);
    await submit();
    await poll();
    expect(text()).toContain(EXPIRED_TEXT);
  });

  it("wraps instead of scrolling sideways at phone width", () => {
    render(<LinkDeviceScreen api={fakeApi()} defaultName="Safari on macOS" onLinked={vi.fn()} />);
    expect(field().className).toContain("w-full");
    expect(field().className).toContain("min-w-0");
    for (const element of container.querySelectorAll("*"))
      expect(element.getAttribute("class") ?? "").not.toMatch(/(^|\s)(min-)?w-(\[|[1-9])/);
  });
});

let setConnection: (state: ConnectionState) => void = () => {};

function StubApp() {
  const device = useAtomValue(deviceSessionAtom);
  const set = useAtomSet(connectionStateAtom);
  useEffect(() => {
    setConnection = set;
  }, [set]);
  return (
    <>
      <p>
        Inbox · {device?.device.name} · {device?.device.permissions.join(" and ")}
      </p>
      <SignInNotice />
    </>
  );
}

const connect = (state: ConnectionState) =>
  act(async () => {
    setConnection(state);
    await Promise.resolve();
    await Promise.resolve();
  });

describe("remote root", () => {
  it("moves from the link screen to the Inbox without a reload", async () => {
    const api = fakeApi({ statuses: ["approved"] });
    render(
      <RemoteRoot
        initial={{ _tag: "unlinked", reason: "signedOut" }}
        api={api}
        detect={() => Promise.resolve({ _tag: "unlinked", reason: "signedOut" })}
        app={<StubApp />}
      />,
    );
    await submit();
    await poll();
    expect(text()).toContain("Inbox · Jane's MacBook Air · mail");
    expect(container.querySelector("h1")).toBeNull();
  });

  it("asks to link this app on its own when another app renewed the link", () => {
    render(
      <RemoteRoot
        initial={{ _tag: "unlinked", reason: "replaced" }}
        api={fakeApi()}
        detect={() => Promise.resolve({ _tag: "unlinked", reason: "replaced" })}
        app={<StubApp />}
      />,
    );
    expect(container.querySelector("h1")?.textContent).toBe("Link this device");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(REPLACED_TEXT);
    expect(REPLACED_TEXT).toBe(
      "Another Kinglet app on this device renewed this link. Link this app on its own.",
    );
    expect(field()).not.toBeNull();
  });

  it("says nothing about another app when the device was signed out", () => {
    render(
      <RemoteRoot
        initial={{ _tag: "unlinked", reason: "signedOut" }}
        api={fakeApi()}
        detect={() => Promise.resolve({ _tag: "unlinked", reason: "signedOut" })}
        app={<StubApp />}
      />,
    );
    expect(text()).not.toContain(REPLACED_TEXT);
  });

  it("renews an old session and keeps the renewed one", async () => {
    const api = fakeApi();
    api.renew.mockResolvedValue({ ...session, device: { ...session.device, name: "Jane's Air" } });
    render(
      <RemoteRoot
        initial={{ _tag: "linked", session: { ...session, renew: true } }}
        api={api}
        detect={() => Promise.resolve({ _tag: "unlinked", reason: "signedOut" })}
        app={<StubApp />}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.renew).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Inbox · Jane's Air");
  });

  it("does not renew a fresh session", async () => {
    const api = fakeApi();
    render(
      <RemoteRoot
        initial={{ _tag: "linked", session }}
        api={api}
        detect={() => Promise.resolve({ _tag: "unlinked", reason: "signedOut" })}
        app={<StubApp />}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.renew).not.toHaveBeenCalled();
  });

  it("shows Link this device and no mail once the session is revoked", async () => {
    const detect = vi.fn<() => Promise<Listener>>(() =>
      Promise.resolve({ _tag: "unlinked", reason: "signedOut" }),
    );
    render(
      <RemoteRoot
        initial={{ _tag: "linked", session }}
        api={fakeApi()}
        detect={detect}
        app={<StubApp />}
      />,
    );
    await connect("connected");
    expect(detect).not.toHaveBeenCalled();
    await connect("signedOut");
    expect(detect).toHaveBeenCalledTimes(1);
    expect(container.querySelector("h1")?.textContent).toBe("Link this device");
    expect(text()).not.toContain("Inbox");
    expect(text()).not.toContain("Sign in to Kinglet");
    expect(text()).not.toContain("sign-in link");
  });

  it("picks up new permissions when the socket reconnects", async () => {
    const detect = vi.fn<() => Promise<Listener>>(() =>
      Promise.resolve({
        _tag: "linked",
        session: { ...session, device: { ...session.device, permissions: ["mail", "assistant"] } },
      }),
    );
    render(
      <RemoteRoot
        initial={{ _tag: "linked", session }}
        api={fakeApi()}
        detect={detect}
        app={<StubApp />}
      />,
    );
    await connect("connected");
    expect(text()).toContain("Inbox · Jane's MacBook Air · mail");
    await connect("disconnected");
    await connect("connected");
    expect(detect).toHaveBeenCalledTimes(1);
    expect(text()).toContain("Inbox · Jane's MacBook Air · mail and assistant");
  });

  it("keeps showing the Inbox while the host is briefly unreachable", async () => {
    const detect = vi.fn<() => Promise<Listener>>(() => Promise.resolve({ _tag: "unavailable" }));
    render(
      <RemoteRoot
        initial={{ _tag: "linked", session }}
        api={fakeApi()}
        detect={detect}
        app={<StubApp />}
      />,
    );
    await connect("connected");
    await connect("disconnected");
    await connect("connected");
    expect(text()).toContain("Inbox");
  });
});
