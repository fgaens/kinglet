import { useAtomSet } from "@effect/atom-react";
import type { AccountId, DeviceSession } from "@kinglet/contracts";
import { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThisDeviceBlock } from "../src/components/settings/DevicesBlock.tsx";
import { RemoteRoot, UPDATE_READY_TEXT } from "../src/components/shell/RemoteRoot.tsx";
import { RETRY_EVERY_MS, UNREACHABLE_TITLE } from "../src/components/shell/UnreachableScreen.tsx";
import { LAST_HOST_KEY } from "../src/lib/connection.ts";
import { DRAFT_COPIES_KEY, OPEN_DRAFT_KEY } from "../src/lib/drafts.ts";
import {
  CHUNK_RELOAD_KEY,
  launchListener,
  launchReason,
  loadChunk,
  type Platform,
} from "../src/lib/homeScreen.ts";
import { connectionStateAtom, type ConnectionState } from "../src/rpc/client.ts";
import { detectListener, type DeviceApi, type Listener } from "../src/rpc/device.ts";
import { composeAtom } from "../src/state/mail.ts";
import { LAUNCH_MESSAGE } from "../src/worker/serviceWorker.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const homeScreenAgent =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const macSafari =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";
const electron =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Kinglet/0.1.0 Chrome/140.0.7339.41 Electron/45.5.0 Safari/537.36";

const installedApp: Platform = {
  userAgent: homeScreenAgent,
  touchPoints: 5,
  installed: true,
  appleStandalone: true,
  secure: true,
};

const session: DeviceSession = {
  device: {
    id: "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceSession["device"]["id"],
    name: "Kinglet on iPhone",
    permissions: ["mail"],
  },
  environment: { id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04", name: "Home Mac" },
  renew: false,
  build: "b7e3c1d9a2f4",
};

class FakeWorkers extends EventTarget {
  controller: { readonly postMessage: ReturnType<typeof vi.fn> } | null = null;
  readonly registration = {
    update: vi.fn(() => Promise.resolve()),
    unregister: vi.fn(() => Promise.resolve(true)),
  };
  readonly register = vi.fn(() => Promise.resolve(this.registration));
  readonly getRegistrations = vi.fn(() => Promise.resolve([this.registration]));
  readonly startMessages = vi.fn();
}

const cacheNames = new Set<string>();
const fakeCaches = {
  keys: vi.fn(() => Promise.resolve([...cacheNames])),
  delete: vi.fn((name: string) => Promise.resolve(cacheNames.delete(name))),
};

let workers: FakeWorkers;
let container: HTMLDivElement;
let root: Root;
let visibility: DocumentVisibilityState = "visible";
let buildMeta: HTMLMetaElement;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  vi.setSystemTime(new Date(2026, 11, 19, 14, 32, 0));
  workers = new FakeWorkers();
  cacheNames.clear();
  cacheNames.add("kinglet-b7e3c1d9a2f4");
  cacheNames.add("someone-else");
  fakeCaches.keys.mockClear();
  fakeCaches.delete.mockClear();
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: workers });
  Object.defineProperty(globalThis, "caches", { configurable: true, value: fakeCaches });
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  buildMeta = document.createElement("meta");
  buildMeta.name = "kinglet-build";
  buildMeta.content = "b7e3c1d9a2f4";
  document.head.append(buildMeta);
  window.localStorage.clear();
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  buildMeta.remove();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "serviceWorker");
  Reflect.deleteProperty(globalThis, "caches");
  Reflect.deleteProperty(document, "visibilityState");
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const fakeApi = (): DeviceApi => ({
  request: vi.fn<DeviceApi["request"]>(() =>
    Promise.resolve({ _tag: "ticket", ticket: { code: "482913", expiresIn: 300 } }),
  ),
  status: vi.fn<DeviceApi["status"]>(() => Promise.resolve("pending" as const)),
  collect: vi.fn<DeviceApi["collect"]>(() => Promise.resolve({ _tag: "linked", session })),
  renew: vi.fn<DeviceApi["renew"]>(() => Promise.resolve(null)),
  signOut: vi.fn<DeviceApi["signOut"]>(() => Promise.resolve(true)),
});

let setConnection: (state: ConnectionState) => void = () => undefined;

function Inbox(props: { readonly writing?: boolean }) {
  const set = useAtomSet(connectionStateAtom);
  const compose = useAtomSet(composeAtom);
  useEffect(() => {
    setConnection = set;
  }, [set]);
  useEffect(() => {
    if (props.writing !== true) return;
    compose({
      accountId: "a1" as AccountId,
      to: "jane@example.com",
      cc: "",
      bcc: "",
      subject: "Re: Plans",
      text: "Sounds good",
      replyToMessageId: null,
    });
  }, [compose, props.writing]);
  return <p>Inbox</p>;
}

const flush = () =>
  act(async () => {
    for (let step = 0; step < 10; step++) await Promise.resolve();
  });

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const text = () => container.textContent ?? "";

const button = (label: string) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent === label);

const show = async (input: {
  readonly initial: Listener;
  readonly platform?: Platform;
  readonly detect?: () => Promise<Listener>;
  readonly reload?: () => void;
  readonly app?: ReactNode;
}) => {
  const initial = input.initial._tag === "administrative" ? null : input.initial;
  if (initial === null) throw new Error("The administrative listener renders App directly");
  act(() =>
    root.render(
      <RemoteRoot
        initial={initial}
        api={fakeApi()}
        detect={input.detect ?? (() => Promise.resolve({ _tag: "linked", session }))}
        app={input.app ?? <Inbox />}
        platform={input.platform ?? installedApp}
        reload={input.reload ?? vi.fn()}
      />,
    ),
  );
  await flush();
};

const connect = async (state: ConnectionState) => {
  act(() => setConnection(state));
  await flush();
};

const linked: Listener = { _tag: "linked", session };

describe("registering the worker", () => {
  it("registers /sw.js with scope / in the installed app with a linked device", async () => {
    await show({ initial: linked });
    expect(text()).toContain("Inbox");
    expect(workers.register).toHaveBeenCalledWith("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  });

  it.each([
    ["a Safari tab", { ...installedApp, installed: false }],
    [
      "a desktop browser tab",
      { ...installedApp, userAgent: macSafari, touchPoints: 0, installed: false },
    ],
    ["the administrative address", { ...installedApp, secure: false }],
    ["the desktop app", { ...installedApp, userAgent: electron, touchPoints: 0 }],
  ])("does not register in %s", async (_name, platform) => {
    await show({ initial: linked, platform });
    expect(text()).toContain("Inbox");
    expect(workers.register).not.toHaveBeenCalled();
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    workers.dispatchEvent(new Event("controllerchange"));
    expect(workers.registration.update).not.toHaveBeenCalled();
  });

  it("does not register before the device is linked", async () => {
    await show({ initial: { _tag: "unlinked", reason: "signedOut" } });
    expect(text()).toContain("Link this device");
    expect(workers.register).not.toHaveBeenCalled();
  });
});

describe("updates", () => {
  it("checks for a new worker when the host reports another build on return", async () => {
    const detect = vi.fn<() => Promise<Listener>>(() => Promise.resolve(linked));
    await show({ initial: linked, detect });
    expect(workers.registration.update).not.toHaveBeenCalled();
    detect.mockResolvedValue({ _tag: "linked", session: { ...session, build: "c4d5e6f7a8b9" } });
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(detect).not.toHaveBeenCalled();
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(detect).toHaveBeenCalledTimes(1);
    expect(workers.registration.update).toHaveBeenCalledTimes(1);
  });

  it("checks for a new worker when the socket reconnects to an updated host", async () => {
    const detect = vi.fn<() => Promise<Listener>>(() =>
      Promise.resolve({ _tag: "linked", session: { ...session, build: "c4d5e6f7a8b9" } }),
    );
    await show({ initial: linked, detect });
    await connect("connected");
    await connect("disconnected");
    await connect("connected");
    expect(workers.registration.update).toHaveBeenCalledTimes(1);
  });

  it("checks at once when the page is older than the host", async () => {
    await show({ initial: { _tag: "linked", session: { ...session, build: "c4d5e6f7a8b9" } } });
    expect(workers.registration.update).toHaveBeenCalledTimes(1);
  });

  it("reloads once the new worker takes over", async () => {
    workers.controller = { postMessage: vi.fn() };
    const reload = vi.fn();
    await show({
      initial: { _tag: "linked", session: { ...session, build: "c4d5e6f7a8b9" } },
      reload,
    });
    workers.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload when the first worker takes over or the page is current", async () => {
    const reload = vi.fn();
    await show({ initial: linked, reload });
    workers.dispatchEvent(new Event("controllerchange"));
    workers.dispatchEvent(new Event("controllerchange"));
    expect(reload).not.toHaveBeenCalled();
  });

  it("offers Update ready · Reload instead while a reply is open", async () => {
    workers.controller = { postMessage: vi.fn() };
    const reload = vi.fn();
    await show({
      initial: { _tag: "linked", session: { ...session, build: "c4d5e6f7a8b9" } },
      reload,
      app: <Inbox writing />,
    });
    act(() => {
      workers.dispatchEvent(new Event("controllerchange"));
    });
    expect(reload).not.toHaveBeenCalled();
    expect(container.querySelector('[data-banner="update"]')?.textContent).toBe(
      `${UPDATE_READY_TEXT} · Reload`,
    );
    expect(text()).toContain("Inbox");
    act(() => button("Reload")?.click());
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("a failed lazy part", () => {
  it("reloads once, then gives up", async () => {
    const reload = vi.fn();
    const failure = new TypeError("Failed to fetch dynamically imported module");
    void loadChunk(() => Promise.reject(failure), reload);
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)).not.toBeNull();
    await expect(loadChunk(() => Promise.reject(failure), reload)).rejects.toBe(failure);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });

  it("forgets the reload once a part loads", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
    expect(await loadChunk(() => Promise.resolve("Settings"), vi.fn())).toBe("Settings");
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });
});

describe("removing the worker", () => {
  const removed = () => {
    expect(workers.registration.unregister).toHaveBeenCalledTimes(1);
    expect([...cacheNames]).toEqual(["someone-else"]);
  };

  it("happens when the host answers 401 at launch", async () => {
    window.localStorage.setItem(LAST_HOST_KEY, JSON.stringify({ hostName: "Home Mac" }));
    await show({ initial: { _tag: "unlinked", reason: "signedOut" } });
    removed();
    expect(window.localStorage.getItem(LAST_HOST_KEY)).toBeNull();
  });

  it("happens when the device is revoked while in use", async () => {
    const detect = vi.fn<() => Promise<Listener>>(() =>
      Promise.resolve({ _tag: "unlinked", reason: "signedOut" }),
    );
    await show({ initial: linked, detect });
    await connect("connected");
    expect(workers.registration.unregister).not.toHaveBeenCalled();
    await connect("signedOut");
    expect(text()).toContain("Link this device");
    removed();
  });

  it("happens on sign-out", async () => {
    const signedOut = vi.fn();
    act(() =>
      root.render(
        <ThisDeviceBlock
          session={session}
          signOut={() => Promise.resolve(true)}
          onSignedOut={signedOut}
        />,
      ),
    );
    act(() => button("Sign out")?.click());
    await flush();
    expect(signedOut).toHaveBeenCalledTimes(1);
    removed();
  });

  it("happens when an iPhone revoked while offline gets its network back", async () => {
    let answer: Listener = { _tag: "unavailable", reason: { _tag: "network" } };
    const detect = vi.fn<() => Promise<Listener>>(() => Promise.resolve(answer));
    await show({
      initial: { _tag: "unavailable", reason: { _tag: "network" }, cached: true },
      detect,
    });
    expect(text()).toContain(UNREACHABLE_TITLE);
    answer = { _tag: "unlinked", reason: "signedOut" };
    window.dispatchEvent(new Event("online"));
    await flush();
    expect(container.querySelector("h1")?.textContent).toBe("Link this device");
    expect(text()).not.toContain("Inbox");
    removed();
  });

  it("loses the draft an iPhone revoked while offline could not save", async () => {
    const draftId = "6f1c2a3e-1b2c-4d5e-8f90-123456789abc";
    window.localStorage.setItem(
      LAST_HOST_KEY,
      JSON.stringify({
        hostName: "Home Mac",
        environmentId: session.environment.id,
        lastContact: "2026-12-19T13:32:00.000Z",
      }),
    );
    window.localStorage.setItem(
      DRAFT_COPIES_KEY,
      JSON.stringify({
        environmentId: session.environment.id,
        drafts: {
          [draftId]: {
            baseVersion: 0,
            content: {
              accountId: "a1",
              to: "jane@example.com",
              cc: "",
              bcc: "",
              subject: "Re: Plans",
              text: "Sounds good",
              replyToMessageId: null,
              replyHeaders: null,
              followUpDays: null,
            },
            changedAt: "2026-12-19T13:31:00.000Z",
          },
        },
      }),
    );
    window.localStorage.setItem(
      OPEN_DRAFT_KEY,
      JSON.stringify({ id: draftId, at: "2026-12-19T13:31:00.000Z" }),
    );
    let answer: Listener = { _tag: "unavailable", reason: { _tag: "network" } };
    await show({
      initial: { _tag: "unavailable", reason: { _tag: "network" }, cached: true },
      detect: () => Promise.resolve(answer),
    });
    expect(window.localStorage.getItem(DRAFT_COPIES_KEY)).not.toBeNull();
    answer = { _tag: "unlinked", reason: "signedOut" };
    window.dispatchEvent(new Event("online"));
    await flush();
    expect(container.querySelector("h1")?.textContent).toBe("Link this device");
    expect(window.localStorage.getItem(DRAFT_COPIES_KEY)).toBeNull();
    expect(window.localStorage.getItem(OPEN_DRAFT_KEY)).toBeNull();
    expect(window.localStorage.getItem(LAST_HOST_KEY)).toBeNull();
  });
});

describe("unreachable launch", () => {
  beforeEach(() => {
    window.localStorage.setItem(
      LAST_HOST_KEY,
      JSON.stringify({
        hostName: "Home Mac",
        environmentId: session.environment.id,
        lastContact: new Date(2026, 11, 19, 9, 41).toISOString(),
      }),
    );
  });

  it("asks the worker why it served the cached page", async () => {
    workers.controller = {
      postMessage: vi.fn((message: unknown) => {
        expect(message).toEqual({ type: LAUNCH_MESSAGE });
        workers.dispatchEvent(
          new MessageEvent("message", {
            data: { type: LAUNCH_MESSAGE, reason: { _tag: "status", status: 502 } },
          }),
        );
      }),
    };
    expect(await launchReason()).toEqual({ _tag: "status", status: 502 });
    expect(workers.startMessages).toHaveBeenCalledTimes(1);
  });

  it("does not wait for a worker that is absent or silent", async () => {
    expect(await launchReason()).toBeNull();
    workers.controller = { postMessage: vi.fn() };
    const reason = launchReason();
    await vi.advanceTimersByTimeAsync(500);
    expect(await reason).toBeNull();
  });

  it("shows the screen at once when Tailscale is off and keeps checking", async () => {
    const detect = vi.fn<() => Promise<Listener>>(() => new Promise(() => undefined));
    const listener = await launchListener({
      reason: () => Promise.resolve({ _tag: "network" }),
      detect,
    });
    expect(detect).not.toHaveBeenCalled();
    await show({ initial: listener, detect });
    expect(container.querySelector("h1")?.textContent).toBe(UNREACHABLE_TITLE);
    expect(text()).toContain("Home Mac · Last contact 09:41");
    expect(text()).toContain("No connection to Home Mac.");
    expect(text()).toContain(
      "Check that Tailscale is on and Home Mac is awake. If its address changed, open the new address in Safari and add Kinglet again.",
    );
    expect(detect).toHaveBeenCalledTimes(1);
  });

  it("opens the Inbox by itself within 30 seconds after the host wakes", async () => {
    let answer: Listener = { _tag: "unavailable", reason: { _tag: "timeout" } };
    const detect = vi.fn<() => Promise<Listener>>(() => Promise.resolve(answer));
    await show({ initial: { _tag: "unavailable", reason: { _tag: "timeout" } }, detect });
    expect(text()).toContain("No answer from Home Mac within 4 seconds.");
    expect(detect).not.toHaveBeenCalled();
    await wait(RETRY_EVERY_MS);
    expect(detect).toHaveBeenCalledTimes(1);
    expect(text()).toContain(UNREACHABLE_TITLE);
    answer = linked;
    await wait(RETRY_EVERY_MS);
    expect(detect).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Inbox");
    expect(RETRY_EVERY_MS).toBe(30_000);
  });

  it("retries when the app returns to the front, not while it is away", async () => {
    const detect = vi.fn<() => Promise<Listener>>(() =>
      Promise.resolve({ _tag: "unavailable", reason: { _tag: "status", status: 503 } }),
    );
    await show({
      initial: { _tag: "unavailable", reason: { _tag: "status", status: 503 } },
      detect,
    });
    expect(text()).toContain("Remote access is off on Home Mac.");
    visibility = "hidden";
    await wait(RETRY_EVERY_MS * 2);
    expect(detect).not.toHaveBeenCalled();
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(detect).toHaveBeenCalledTimes(1);
    act(() => button("Retry")?.click());
    await flush();
    expect(detect).toHaveBeenCalledTimes(2);
  });

  it("names Tailscale Serve's 502 and a slow route", async () => {
    await show({ initial: { _tag: "unavailable", reason: { _tag: "status", status: 502 } } });
    expect(text()).toContain("Kinglet is not running on Home Mac.");
  });

  it("waits for the device check while the route is slow", async () => {
    let answer: (listener: Listener) => void = () => undefined;
    const launched = launchListener({
      reason: () => Promise.resolve(null),
      detect: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    let result: Listener | null = null;
    void launched.then((listener) => {
      result = listener;
    });
    await wait(3_000);
    expect(result).toBeNull();
    answer(linked);
    await flush();
    expect(result).toEqual(linked);
  });

  it("says the host's name is unknown without a last contact", async () => {
    window.localStorage.clear();
    await show({ initial: { _tag: "unavailable" } });
    expect(text()).toContain("No answer from the host.");
    expect(text()).toContain("Check that Tailscale is on and the host is awake.");
    expect(text()).not.toContain("Last contact");
  });

  it("gives up on the device check after 4 seconds remotely and 10 on the administrative address", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const request = vi.fn<typeof fetch>(() =>
      Promise.reject(new DOMException("The operation timed out.", "TimeoutError")),
    );
    expect(await detectListener(request, true)).toEqual({
      _tag: "unavailable",
      reason: { _tag: "timeout" },
    });
    expect(timeout).toHaveBeenLastCalledWith(4_000);
    expect(await detectListener(request, false)).toEqual({ _tag: "administrative" });
    expect(timeout).toHaveBeenLastCalledWith(10_000);
    timeout.mockRestore();
  });
});
