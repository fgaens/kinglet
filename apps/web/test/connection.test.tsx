import { RegistryContext, scheduleTask } from "@effect/atom-react";
import type { DeviceSession, Environment, IsoDateTime } from "@kinglet/contracts";
import { Effect, Fiber } from "effect";
import { AtomRegistry, type Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionSheet } from "../src/components/mail/ActionSheet.tsx";
import { BottomBar, Toolbar } from "../src/components/mail/Reader.tsx";
import { ThisDeviceBlock } from "../src/components/settings/DevicesBlock.tsx";
import { AppShell } from "../src/components/shell/AppShell.tsx";
import { RemoteRoot } from "../src/components/shell/RemoteRoot.tsx";
import { useConnectionWatch } from "../src/hooks/useConnection.ts";
import { contactTime, LAST_HOST_KEY } from "../src/lib/connection.ts";
import {
  connectionStateAtom,
  deviceSessionAtom,
  retryConnection,
  type ConnectionState,
} from "../src/rpc/client.ts";
import type { DeviceApi } from "../src/rpc/device.ts";
import { environmentAtom } from "../src/state/environment.ts";
import { fakeActions } from "./support/fakeActions.ts";
import { resetViewport, setViewport, viewports, type Viewport } from "./support/viewport.ts";

const reloads = vi.hoisted(() => ({ mail: 0, environment: 0 }));

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const { Effect } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return {
    ...original,
    reloadMailAtom: Atom.fn(() =>
      Effect.sync(() => {
        reloads.mail += 1;
      }),
    ),
  };
});

vi.mock("../src/state/environment.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/environment.ts")>();
  const { Effect } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return {
    ...original,
    reloadEnvironmentAtom: Atom.fn(() =>
      Effect.sync(() => {
        reloads.environment += 1;
      }),
    ),
  };
});

vi.mock("../src/rpc/client.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/rpc/client.ts")>()),
  retryConnection: vi.fn(),
}));

vi.mock("../src/components/shell/EnvironmentStatus.tsx", () => ({
  EnvironmentStatus: () => null,
}));
vi.mock("../src/components/shell/NotificationToggle.tsx", () => ({
  NotificationToggle: () => null,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

const session: DeviceSession = {
  device: {
    id: "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceSession["device"]["id"],
    name: "Jane's iPhone",
    permissions: ["mail"],
  },
  environment: { id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04", name: "Home Mac" },
  renew: false,
};

const fakeApi = (): DeviceApi => ({
  request: vi.fn<DeviceApi["request"]>(() =>
    Promise.resolve({ _tag: "ticket", ticket: { code: "482913", expiresIn: 300 } }),
  ),
  status: vi.fn<DeviceApi["status"]>(() => Promise.resolve("pending")),
  collect: vi.fn<DeviceApi["collect"]>(() => Promise.resolve({ _tag: "linked", session })),
  renew: vi.fn<DeviceApi["renew"]>(() => Promise.resolve(null)),
  signOut: vi.fn<DeviceApi["signOut"]>(() => Promise.resolve(true)),
});

let container: HTMLDivElement;
let root: Root;
let registry: AtomRegistry.AtomRegistry;
let online = true;
let visibility: DocumentVisibilityState = "visible";

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  vi.setSystemTime(new Date(2026, 11, 19, 14, 32, 0));
  reloads.mail = 0;
  reloads.environment = 0;
  vi.mocked(retryConnection).mockClear();
  online = true;
  visibility = "visible";
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  window.localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  resetViewport();
  Reflect.deleteProperty(navigator, "onLine");
  Reflect.deleteProperty(document, "visibilityState");
  window.localStorage.clear();
});

function Watch() {
  useConnectionWatch();
  return null;
}

const start = (
  viewport: Viewport,
  children: ReactNode,
  values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [[environmentAtom, environment]],
) => {
  setViewport(viewport);
  registry = AtomRegistry.make({ initialValues: values, scheduleTask });
  registry.set(connectionStateAtom, "connected");
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <Watch />
        {children}
      </RegistryContext.Provider>,
    ),
  );
};

const inbox = (
  <>
    <AppShell
      sidebar={() => null}
      list={() => <p>Inbox list</p>}
      reader={() => null}
      assistant={() => null}
      assistantOpen={false}
    />
    <BottomBar actions={fakeActions()} onSheet={vi.fn()} onDeletePermanently={vi.fn()} />
  </>
);

const connection = (state: ConnectionState) => act(() => registry.set(connectionStateAtom, state));

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

const banner = () => document.querySelector<HTMLElement>('[data-banner="connection"]');

const byLabel = (label: string) =>
  document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;

const network = (value: boolean) =>
  act(() => {
    online = value;
    window.dispatchEvent(new Event(value ? "online" : "offline"));
  });

const background = (ms: number) => {
  act(() => {
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  wait(ms);
  act(() => {
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

const stored = () => {
  const value = window.localStorage.getItem(LAST_HOST_KEY);
  return value === null ? null : (JSON.parse(value) as Record<string, string>);
};

const offlineText = (lastContact: Date) =>
  `Can't reach Home Mac · Last contact ${contactTime(lastContact.getTime())} · Retry`;

describe("connection banner on a phone", () => {
  it("shows no message for a 1-second drop", () => {
    start(viewports.phonePortrait, inbox);
    connection("disconnected");
    wait(1_000);
    expect(banner()).toBeNull();
    expect(byLabel("Archive").disabled).toBe(false);
    connection("connected");
    wait(15_000);
    expect(banner()).toBeNull();
    expect(byLabel("Archive").disabled).toBe(false);
  });

  it("shows Reconnecting… after 2 seconds and disables the change actions", () => {
    start(viewports.phonePortrait, inbox);
    connection("disconnected");
    wait(1_999);
    expect(banner()).toBeNull();
    wait(1);
    expect(banner()?.textContent).toBe("Reconnecting…");
    expect(byLabel("Archive").disabled).toBe(true);
    expect(byLabel("Delete").disabled).toBe(true);
    expect(byLabel("Add to Reply later").disabled).toBe(true);
    expect(byLabel("Reply").disabled).toBe(false);
    expect(byLabel("More").disabled).toBe(false);
  });

  it("says the host cannot be reached after 10 seconds and keeps the Inbox", () => {
    start(viewports.phonePortrait, inbox);
    const dropped = new Date();
    connection("disconnected");
    wait(9_999);
    expect(banner()?.textContent).toBe("Reconnecting…");
    wait(1);
    expect(banner()?.textContent).toBe(offlineText(dropped));
    expect(document.body.textContent).toContain("Inbox list");
    expect(byLabel("Archive").disabled).toBe(true);
    expect(banner()?.className).toContain("pt-safe");
    const list = document.querySelector('[data-pane="list"]')!;
    expect(list.className).not.toContain("pt-safe");
    connection("connected");
    expect(banner()).toBeNull();
    expect(list.className).toContain("pt-safe");
    expect(byLabel("Archive").disabled).toBe(false);
  });

  it("restarts the socket on Retry and tries again before saying it again", () => {
    start(viewports.phonePortrait, inbox);
    connection("disconnected");
    wait(12_000);
    const retry = [...banner()!.querySelectorAll("button")].find(
      (button) => button.textContent === "Retry",
    )!;
    act(() => retry.click());
    expect(retryConnection).toHaveBeenCalledTimes(1);
    expect(banner()?.textContent).toBe("Reconnecting…");
    wait(7_999);
    expect(banner()?.textContent).toBe("Reconnecting…");
    wait(1);
    expect(banner()?.textContent).toContain("Can't reach Home Mac");
  });

  it("ends the reconnect wait at once on Retry", async () => {
    vi.useRealTimers();
    const actual =
      await vi.importActual<typeof import("../src/rpc/client.ts")>("../src/rpc/client.ts");
    let attempts = 0;
    const fiber = Effect.runFork(
      Effect.sync(() => {
        attempts += 1;
      }).pipe(Effect.andThen(Effect.fail("closed")), Effect.retry(actual.reconnectPolicy)),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(attempts).toBe(1);
    actual.retryConnection();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(attempts).toBe(2);
    await Effect.runPromise(Fiber.interrupt(fiber));
  });

  it("says the host cannot be reached at once when the device has no network", () => {
    start(viewports.phonePortrait, inbox);
    network(false);
    expect(banner()?.textContent).toBe(offlineText(new Date()));
    expect(byLabel("Archive").disabled).toBe(true);
    network(true);
    expect(banner()).toBeNull();
    expect(byLabel("Archive").disabled).toBe(false);
  });

  it("disables the changes in the action sheet and keeps Reply and Copy sender", () => {
    start(
      viewports.phonePortrait,
      <ActionSheet
        open
        onOpenChange={vi.fn()}
        actions={fakeActions()}
        inSearch={false}
        now={new Date()}
        onOpenMessage={undefined}
        onDeletePermanently={vi.fn()}
      />,
    );
    network(false);
    const item = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-sheet="actions"] li button')].find(
        (button) => button.textContent?.trim().startsWith(label) === true,
      )!;
    for (const label of ["Archive", "Snooze", "Mark unread", "Move to folder", "Delete"])
      expect(item(label).disabled).toBe(true);
    for (const label of ["Reply", "Forward", "Search for sender", "Copy sender address"])
      expect(item(label).disabled).toBe(false);
  });

  it("shows no banner and keeps the toolbar in a wide window", () => {
    start(
      viewports.desktop,
      <>
        <AppShell
          sidebar={() => null}
          list={() => <p>Inbox list</p>}
          reader={() => <Toolbar actions={fakeActions()} onAsk={null} />}
          assistant={() => null}
          assistantOpen={false}
        />
      </>,
    );
    connection("disconnected");
    wait(15_000);
    network(false);
    expect(banner()).toBeNull();
    expect(byLabel("Archive (e)").disabled).toBe(false);
  });
});

describe("returning to the app", () => {
  it("reloads the lists, counts and health after 31 seconds in the background", () => {
    start(viewports.phonePortrait, inbox);
    background(31_000);
    expect(reloads).toEqual({ mail: 1, environment: 1 });
  });

  it("does not reload after 20 seconds in the background", () => {
    start(viewports.phonePortrait, inbox);
    background(20_000);
    expect(reloads).toEqual({ mail: 0, environment: 0 });
  });
});

describe("kinglet.lastHost", () => {
  const linked: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [
    [deviceSessionAtom, session],
    [environmentAtom, environment],
  ];

  it("keeps the host name and last contact, written at most once a minute", () => {
    const writes = vi.spyOn(Storage.prototype, "setItem");
    start(viewports.phonePortrait, inbox, linked);
    expect(stored()).toEqual({
      hostName: "Home Mac",
      environmentId: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04",
      lastContact: new Date(2026, 11, 19, 14, 32, 0).toISOString(),
    });
    const hostWrites = () => writes.mock.calls.filter(([key]) => key === LAST_HOST_KEY).length;
    expect(hostWrites()).toBe(1);
    connection("disconnected");
    wait(10_000);
    connection("connected");
    wait(49_999);
    expect(hostWrites()).toBe(1);
    wait(20_001);
    expect(hostWrites()).toBe(2);
    expect(stored()?.lastContact).toBe(new Date(2026, 11, 19, 14, 33, 10).toISOString());
    writes.mockRestore();
  });

  it("is not kept on the administrative address", () => {
    start(viewports.phonePortrait, inbox);
    wait(61_000);
    expect(stored()).toBeNull();
  });

  it("is removed when the session ends with a 401", () => {
    start(viewports.phonePortrait, inbox, linked);
    expect(stored()).not.toBeNull();
    connection("signedOut");
    expect(stored()).toBeNull();
  });

  it("is removed when the host answers 401 at launch", () => {
    window.localStorage.setItem(LAST_HOST_KEY, JSON.stringify({ hostName: "Home Mac" }));
    setViewport(viewports.phonePortrait);
    act(() =>
      root.render(
        <RemoteRoot
          initial={{ _tag: "unlinked", reason: "signedOut" }}
          api={fakeApi()}
          detect={() => Promise.resolve({ _tag: "unlinked", reason: "signedOut" })}
          app={<p>Inbox</p>}
        />,
      ),
    );
    expect(stored()).toBeNull();
  });

  it("is removed on sign-out", async () => {
    window.localStorage.setItem(LAST_HOST_KEY, JSON.stringify({ hostName: "Home Mac" }));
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
    const button = [...container.querySelectorAll("button")].find(
      (element) => element.textContent === "Sign out",
    )!;
    await act(async () => {
      button.click();
      await Promise.resolve();
    });
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(stored()).toBeNull();
  });
});
