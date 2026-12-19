import { RegistryContext, scheduleTask, useAtomSet } from "@effect/atom-react";
import type {
  AccountId,
  DeviceSession,
  DraftSaveInput,
  Environment,
  IsoDateTime,
  MessageId,
} from "@kinglet/contracts";
import { Effect, Fiber } from "effect";
import { AtomRegistry, type Atom } from "effect/reactivity";
import { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionSheet } from "../src/components/mail/ActionSheet.tsx";
import { ComposeDialog } from "../src/components/mail/ComposeDialog.tsx";
import { BottomBar, Toolbar } from "../src/components/mail/Reader.tsx";
import { ThisDeviceBlock } from "../src/components/settings/DevicesBlock.tsx";
import { AppShell } from "../src/components/shell/AppShell.tsx";
import { RemoteRoot } from "../src/components/shell/RemoteRoot.tsx";
import { useConnectionWatch } from "../src/hooks/useConnection.ts";
import { useDraftCopies } from "../src/hooks/useDrafts.ts";
import { contactTime, LAST_HOST_KEY } from "../src/lib/connection.ts";
import { DRAFT_COPIES_KEY, OPEN_DRAFT_KEY } from "../src/lib/drafts.ts";
import {
  connectionStateAtom,
  deviceSessionAtom,
  retryConnection,
  type ConnectionState,
} from "../src/rpc/client.ts";
import type { DeviceApi } from "../src/rpc/device.ts";
import { environmentAtom } from "../src/state/environment.ts";
import { composeAtom, type ComposeState } from "../src/state/mail.ts";
import { savedAt, type FakeDrafts } from "./support/drafts.ts";
import { fakeActions } from "./support/fakeActions.ts";
import { resetViewport, setViewport, viewports, type Viewport } from "./support/viewport.ts";

const reloads = vi.hoisted(() => ({ mail: 0, environment: 0 }));
const drafts = vi.hoisted(() => ({ fake: null as FakeDrafts | null }));

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const { Effect } = await import("effect");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const support = await import("./support/drafts.ts");
  drafts.fake = support.fakeDrafts();
  return {
    ...original,
    ...support.draftAtoms(drafts.fake),
    accountsAtom: Atom.make(AsyncResult.success([])),
    sendMailAtom: Atom.fn(() => Effect.void),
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
  drafts.fake!.reset();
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

const iPhone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

const reply: ComposeState = {
  accountId: "acc-1" as AccountId,
  to: "Bob Smith <bob@example.com>",
  cc: "",
  bcc: "",
  subject: "Re: Lunch on Friday?",
  text: "\n\nOn Fri, Bob Smith wrote:\n> Can we move lunch to Friday?",
  replyToMessageId: "m1" as MessageId,
  replyHeaders: { messageIdHeader: "<a@example.com>", references: [] },
};

const draftId = "6f1c2a3e-1b2c-4d5e-8f90-123456789abc";

const fake = () => drafts.fake!;

const whileOnline = (count: number) =>
  Array.from(
    { length: count },
    () => (input: DraftSaveInput) =>
      online
        ? Effect.succeed({ id: input.id, version: 1, updatedAt: savedAt, copy: null })
        : Effect.fail(new Error("socket closed")),
  );

const elapse = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

const typeReply = (text: string) =>
  act(() => {
    const body = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      body,
      `${text}${reply.text}`,
    );
    body.dispatchEvent(new Event("input", { bubbles: true }));
  });

const sendButton = () =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
    ["Send", "Offline", "Sending…"].includes(button.textContent ?? ""),
  )!;

const draftStatus = () => document.querySelector("[data-draft-status]")?.textContent ?? null;

const keptCopy = () =>
  JSON.parse(window.localStorage.getItem(DRAFT_COPIES_KEY) ?? "null") as {
    environmentId: string;
    drafts: Record<string, { content: { text: string } }>;
  } | null;

function Copies() {
  useDraftCopies();
  return null;
}

describe("writing while offline", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => iPhone });
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 5 });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "userAgent");
    Reflect.deleteProperty(navigator, "maxTouchPoints");
  });

  it("disables Send with Offline, keeps the reply on the iPhone and saves it when the connection returns", async () => {
    fake().saveAnswers.push(...whileOnline(8));
    start(
      viewports.phonePortrait,
      <>
        <Copies />
        <ComposeDialog />
      </>,
      [
        [deviceSessionAtom, session],
        [environmentAtom, environment],
        [composeAtom, reply],
      ],
    );
    network(false);
    connection("disconnected");
    typeReply("Friday works");
    expect(sendButton().textContent).toBe("Offline");
    expect(sendButton().disabled).toBe(true);
    await elapse(300);
    expect(keptCopy()?.drafts[Object.keys(keptCopy()!.drafts)[0]!]?.content.text).toBe(
      `Friday works${reply.text}`,
    );
    await elapse(700);
    expect(draftStatus()).toBe("Saved on this iPhone");
    network(true);
    connection("connected");
    await elapse(5_000);
    expect(draftStatus()).toBe("Saved");
    expect(sendButton().textContent).toBe("Send");
    expect(fake().saves.at(-1)?.content.text).toBe(`Friday works${reply.text}`);
    expect(fake().versions.size).toBe(0);
    expect(keptCopy()).toBeNull();
  });

  it("saves a reply kept on the iPhone when Kinglet opens again with a network", async () => {
    window.localStorage.setItem(
      DRAFT_COPIES_KEY,
      JSON.stringify({
        environmentId: environment.description.id,
        drafts: {
          [draftId]: {
            baseVersion: 0,
            content: {
              accountId: "acc-1",
              to: reply.to,
              cc: "",
              bcc: "",
              subject: reply.subject,
              text: `Friday works${reply.text}`,
              replyToMessageId: "m1",
              replyHeaders: reply.replyHeaders,
              followUpDays: null,
            },
            changedAt: "2026-12-19T13:31:00.000Z",
          },
        },
      }),
    );
    start(viewports.phonePortrait, <Copies />, [
      [deviceSessionAtom, session],
      [environmentAtom, environment],
    ]);
    await elapse(0);
    expect(fake().saves).toEqual([
      expect.objectContaining({
        id: draftId,
        baseVersion: 0,
        content: expect.objectContaining({ text: `Friday works${reply.text}` }),
      }),
    ]);
    expect(keptCopy()).toBeNull();
  });
});

describe("revoked while offline", () => {
  it("shows Link this device, forgets the host's name and loses the draft it could not save", async () => {
    Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => iPhone });
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 5 });
    fake().saveAnswers.push(...whileOnline(8));
    let setState: (state: ConnectionState) => void = () => undefined;
    function Phone() {
      const set = useAtomSet(connectionStateAtom);
      const compose = useAtomSet(composeAtom);
      useEffect(() => {
        setState = set;
        set("connected");
        compose(reply);
      }, [set, compose]);
      return (
        <>
          <Watch />
          <p>Inbox list</p>
          <ComposeDialog />
        </>
      );
    }
    let answer: Awaited<ReturnType<Parameters<typeof RemoteRoot>[0]["detect"]>> = {
      _tag: "linked",
      session,
    };
    setViewport(viewports.phonePortrait);
    act(() =>
      root.render(
        <RemoteRoot
          initial={{ _tag: "linked", session }}
          api={fakeApi()}
          detect={() => Promise.resolve(answer)}
          app={<Phone />}
        />,
      ),
    );
    await elapse(0);
    expect(stored()?.hostName).toBe("Home Mac");
    network(false);
    act(() => setState("disconnected"));
    typeReply("Friday works");
    await elapse(1_000);
    expect(draftStatus()).toBe("Saved on this iPhone");
    expect(keptCopy()).not.toBeNull();
    answer = { _tag: "unlinked", reason: "signedOut" };
    network(true);
    act(() => setState("signedOut"));
    await elapse(0);
    expect(document.querySelector("h1")?.textContent).toBe("Link this device");
    expect(document.body.textContent).not.toContain("Inbox list");
    expect(stored()).toBeNull();
    expect(keptCopy()).toBeNull();
    expect(window.localStorage.getItem(OPEN_DRAFT_KEY)).toBeNull();
    expect(fake().versions.size).toBe(0);
    Reflect.deleteProperty(navigator, "userAgent");
    Reflect.deleteProperty(navigator, "maxTouchPoints");
  });
});
