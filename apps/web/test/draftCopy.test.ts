import { RegistryContext, scheduleTask } from "@effect/atom-react";
import type {
  DeviceSession,
  DraftContent,
  DraftId,
  DraftSaved,
  DraftSaveInput,
  MessageId,
} from "@kinglet/contracts";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDraftLifecycle } from "../src/hooks/useDrafts.ts";
import { LAST_HOST_KEY } from "../src/lib/connection.ts";
import { DRAFT_COPIES_KEY, OPEN_DRAFT_KEY } from "../src/lib/drafts.ts";
import { devicePlace, forgetDevice, type Platform } from "../src/lib/homeScreen.ts";
import { deviceSessionAtom } from "../src/rpc/client.ts";
import { draftStoreAtom, draftViewAtom, statusText, type DraftStore } from "../src/state/drafts.ts";
import { noticeAtom } from "../src/state/mail.ts";
import { savedAt, savedDraft, type FakeDrafts } from "./support/drafts.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const drafts = vi.hoisted(() => ({ fake: null as FakeDrafts | null }));

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const support = await import("./support/drafts.ts");
  drafts.fake = support.fakeDrafts();
  return { ...original, ...support.draftAtoms(drafts.fake) };
});

const fake = () => drafts.fake!;

const iPhone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

const environmentId = "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04";

const session: DeviceSession = {
  device: {
    id: "5b1f0c7e-2d4a-4e8b-9a3c-6f7d8e9a0b1c" as DeviceSession["device"]["id"],
    name: "Jane's iPhone",
    permissions: ["mail"],
  },
  environment: { id: environmentId, name: "Home Mac" },
  renew: false,
};

const draftA = "6f1c2a3e-1b2c-4d5e-8f90-123456789abc" as DraftId;
const draftB = "0b9d7c6e-5f4a-4b3c-9d2e-abcdef012345" as DraftId;
const draftC = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d" as DraftId;

const quote = "\n\nOn Fri, Bob Smith wrote:\n> Can we move lunch to Friday?";

const content = (text: string): DraftContent => ({
  accountId: "acc-1" as DraftContent["accountId"],
  to: "Bob Smith <bob@example.com>",
  cc: "",
  bcc: "",
  subject: "Re: Lunch on Friday?",
  text: `${text}${quote}`,
  replyToMessageId: "m1" as MessageId,
  replyHeaders: { messageIdHeader: "<a@example.com>", references: [] },
  followUpDays: null,
});

let registry: AtomRegistry.AtomRegistry;
let store: DraftStore;

const start = (linked = true) => {
  registry = AtomRegistry.make({
    initialValues: linked ? [[deviceSessionAtom, session]] : [],
    scheduleTask,
  });
  store = registry.get(draftStoreAtom);
};

beforeEach(() => {
  fake().reset();
  localStorage.clear();
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  vi.setSystemTime(new Date("2026-12-19T14:40:00.000Z"));
  Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => iPhone });
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 5 });
  start();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "userAgent");
  Reflect.deleteProperty(navigator, "maxTouchPoints");
  localStorage.clear();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const copies = () =>
  JSON.parse(localStorage.getItem(DRAFT_COPIES_KEY) ?? "null") as {
    environmentId: string;
    drafts: Record<string, { baseVersion: number; content: DraftContent; changedAt: string }>;
  } | null;

const copyOf = (id: DraftId) => copies()?.drafts[id] ?? null;

const status = (id: DraftId) => statusText(registry.get(draftViewAtom(id)).status);

const notice = () => registry.get(noticeAtom)?.text ?? null;

const gate = () => {
  let open: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { ready, open: () => open() };
};

const unanswered = () => Effect.fail(new Error("socket closed"));

const answered =
  (saved: Partial<DraftSaved>) =>
  (input: DraftSaveInput): Effect.Effect<DraftSaved> =>
    Effect.succeed({ id: input.id, version: 1, updatedAt: savedAt, copy: null, ...saved });

const keepCopy = (id: DraftId, baseVersion: number, text: string, changedAt: string) => {
  const stored = copies() ?? { environmentId, drafts: {} };
  localStorage.setItem(
    DRAFT_COPIES_KEY,
    JSON.stringify({
      ...stored,
      drafts: { ...stored.drafts, [id]: { baseVersion, content: content(text), changedAt } },
    }),
  );
};

describe("writing the copy", () => {
  it("writes the copy about 300 ms after a change, for this host", async () => {
    store.change(draftA, content("Friday"));
    await wait(299);
    expect(copies()).toBeNull();
    await wait(1);
    expect(copies()).toEqual({
      environmentId,
      drafts: {
        [draftA]: {
          baseVersion: 0,
          content: content("Friday"),
          changedAt: "2026-12-19T14:40:00.000Z",
        },
      },
    });
  });

  it.each(["visibilitychange", "pagehide"] as const)("writes the copy at once on %s", (event) => {
    const container = document.createElement("div");
    const root: Root = createRoot(container);
    function Lifecycle() {
      useDraftLifecycle();
      return null;
    }
    act(() =>
      root.render(
        createElement(RegistryContext.Provider, { value: registry }, createElement(Lifecycle)),
      ),
    );
    store.change(draftA, content("Friday"));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    if (event === "pagehide") window.dispatchEvent(new Event("pagehide"));
    else document.dispatchEvent(new Event("visibilitychange"));
    expect(copyOf(draftA)?.content.text).toBe(`Friday${quote}`);
    Reflect.deleteProperty(document, "visibilityState");
    act(() => root.unmount());
  });

  it("keeps one entry per draft and leaves the other drafts alone", async () => {
    keepCopy(draftC, 2, "Other tab", "2026-12-19T14:30:00.000Z");
    store.change(draftA, content("Friday"));
    await wait(300);
    expect(Object.keys(copies()!.drafts).toSorted()).toEqual([draftA, draftC].toSorted());
  });
});

describe("removing the copy", () => {
  it("removes the copy once the host acknowledges that content", async () => {
    store.change(draftA, content("Friday"));
    await wait(300);
    expect(copyOf(draftA)).not.toBeNull();
    await wait(700);
    expect(fake().saves).toHaveLength(1);
    expect(copies()).toBeNull();
  });

  it("keeps newer text typed while the save was in flight, based on the new version", async () => {
    const answer = gate();
    fake().saveAnswers.push((input) =>
      Effect.promise(() => answer.ready).pipe(Effect.andThen(answered({})(input))),
    );
    store.change(draftA, content("Friday"));
    await wait(1_000);
    store.change(draftA, content("Friday works"));
    await wait(300);
    answer.open();
    await wait(0);
    expect(copyOf(draftA)).toMatchObject({
      baseVersion: 1,
      content: { text: `Friday works${quote}` },
    });
    await wait(1_000);
    expect(fake().saves.map((save) => save.content.text)).toEqual([
      `Friday${quote}`,
      `Friday works${quote}`,
    ]);
    expect(copies()).toBeNull();
  });

  it("does not remove another tab's newer text for the same draft", async () => {
    const answer = gate();
    fake().saveAnswers.push((input) =>
      Effect.promise(() => answer.ready).pipe(Effect.andThen(answered({})(input))),
    );
    store.change(draftA, content("Friday"));
    await wait(1_000);
    keepCopy(draftA, 0, "Friday from the other tab", "2026-12-19T14:40:01.000Z");
    answer.open();
    await wait(0);
    expect(copyOf(draftA)?.content.text).toBe(`Friday from the other tab${quote}`);
  });

  it("removes the copy when the draft is sent or deleted", async () => {
    fake().saveAnswers.push(unanswered);
    store.change(draftA, content("Friday"));
    await wait(1_000);
    expect(copyOf(draftA)).not.toBeNull();
    await store.send(draftA, content("Friday works"));
    expect(copies()).toBeNull();
    fake().saveAnswers.push(unanswered);
    store.change(draftB, content("Saturday"));
    await wait(1_000);
    expect(copyOf(draftB)).not.toBeNull();
    await store.discard(draftB);
    expect(copies()).toBeNull();
  });
});

describe("the status line", () => {
  it("says Saved on this iPhone once the copy is written and the host does not answer", async () => {
    fake().saveAnswers.push(unanswered);
    store.change(draftA, content("Friday"));
    await wait(1_000);
    expect(status(draftA)).toBe("Saved on this iPhone");
    expect(copyOf(draftA)?.content.text).toBe(`Friday${quote}`);
    await wait(1_000);
    expect(status(draftA)).toBe("Saved");
    expect(copies()).toBeNull();
  });

  it("keeps Not saved yet · retrying while the host is unknown and writes nothing", async () => {
    start(false);
    fake().saveAnswers.push(unanswered);
    store.change(draftA, content("Friday"));
    await wait(1_000);
    expect(status(draftA)).toBe("Not saved yet · retrying");
    expect(copies()).toBeNull();
  });

  it("says Not saved on this device when the storage is full and keeps the text", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    fake().saveAnswers.push(unanswered);
    store.change(draftA, content("Friday"));
    await wait(1_000);
    expect(status(draftA)).toBe("Not saved on this device");
    await wait(1_000);
    expect(fake().saves.map((save) => save.content.text)).toEqual([
      `Friday${quote}`,
      `Friday${quote}`,
    ]);
    expect(status(draftA)).toBe("Saved");
  });
});

describe("saving the copies on connect", () => {
  it("saves each copy oldest first with an ordinary save and removes it", async () => {
    keepCopy(draftA, 3, "Newer", "2026-12-19T14:35:00.000Z");
    keepCopy(draftB, 0, "Older", "2026-12-19T14:20:00.000Z");
    await store.restore(environmentId);
    expect(fake().saves).toEqual([
      { id: draftB, baseVersion: 0, content: content("Older") },
      { id: draftA, baseVersion: 3, content: content("Newer") },
    ]);
    expect(copies()).toBeNull();
    expect(notice()).toBeNull();
  });

  it.each([
    ["sent", "This draft was sent from Home Mac. Your text is kept as a new draft."],
    ["discarded", "This draft was deleted on Home Mac. Your text is kept as a new draft."],
  ] as const)("turns a copy for a draft %s elsewhere into a new draft", async (reason, text) => {
    keepCopy(draftA, 2, "Friday works", "2026-12-19T14:35:00.000Z");
    fake().saveAnswers.push(
      answered({ id: draftB, copy: { of: draftA, reason, on: "Home Mac", at: savedAt } }),
    );
    await store.restore(environmentId);
    expect(fake().saves).toEqual([
      { id: draftA, baseVersion: 2, content: content("Friday works") },
    ]);
    expect(notice()).toBe(text);
    expect(copies()).toBeNull();
  });

  it("ignores and removes copies kept for another host", async () => {
    localStorage.setItem(
      DRAFT_COPIES_KEY,
      JSON.stringify({
        environmentId: "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
        drafts: {
          [draftA]: { baseVersion: 0, content: content("Elsewhere"), changedAt: savedAt },
        },
      }),
    );
    await store.restore(environmentId);
    expect(fake().saves).toEqual([]);
    expect(localStorage.getItem(DRAFT_COPIES_KEY)).toBeNull();
  });

  it("drops a copy written for another host when this host writes one", async () => {
    localStorage.setItem(
      DRAFT_COPIES_KEY,
      JSON.stringify({
        environmentId: "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
        drafts: {
          [draftC]: { baseVersion: 0, content: content("Elsewhere"), changedAt: savedAt },
        },
      }),
    );
    store.change(draftA, content("Friday"));
    await wait(300);
    expect(copies()?.environmentId).toBe(environmentId);
    expect(Object.keys(copies()!.drafts)).toEqual([draftA]);
  });

  it("keeps a copy the host refuses and tries again on the next connect", async () => {
    keepCopy(draftA, 0, "Friday", "2026-12-19T14:35:00.000Z");
    fake().saveAnswers.push(() =>
      Effect.fail({ _tag: "DraftError", reason: "account", message: "The account was removed" }),
    );
    await store.restore(environmentId);
    expect(copyOf(draftA)).not.toBeNull();
    await store.restore(environmentId);
    expect(fake().saves).toHaveLength(2);
    expect(copies()).toBeNull();
  });

  it("does not send a copy the open compose is still saving", async () => {
    fake().saveAnswers.push(unanswered);
    store.change(draftA, content("Friday"));
    await wait(1_000);
    expect(fake().saves).toHaveLength(1);
    await store.restore(environmentId);
    expect(fake().saves).toHaveLength(1);
    await wait(1_000);
    expect(fake().saves).toHaveLength(2);
    expect(copies()).toBeNull();
  });

  it("does not save a copy twice when connect fires again during the save", async () => {
    const answer = gate();
    fake().saveAnswers.push((input) =>
      Effect.promise(() => answer.ready).pipe(Effect.andThen(answered({})(input))),
    );
    keepCopy(draftA, 0, "Friday", "2026-12-19T14:35:00.000Z");
    const first = store.restore(environmentId);
    const second = store.restore(environmentId);
    answer.open();
    await Promise.all([first, second]);
    expect(fake().saves).toHaveLength(1);
  });
});

describe("opening a draft that has a copy", () => {
  it("shows the copy's text and saves it", async () => {
    keepCopy(draftA, 1, "Friday works at noon", "2026-12-19T14:35:00.000Z");
    const shown = store.adopt(savedDraft({ id: draftA, version: 1 }));
    expect(shown.text).toBe(`Friday works at noon${quote}`);
    await wait(0);
    expect(fake().saves).toEqual([
      { id: draftA, baseVersion: 1, content: content("Friday works at noon") },
    ]);
    expect(copies()).toBeNull();
  });

  it("forgets a copy the host already has", async () => {
    keepCopy(draftA, 1, "Friday works", "2026-12-19T14:35:00.000Z");
    store.adopt(savedDraft({ id: draftA, version: 1 }));
    await wait(0);
    expect(fake().saves).toEqual([]);
    expect(copies()).toBeNull();
  });
});

describe("ending the device session", () => {
  it("removes the draft copies and the open draft with the host name", async () => {
    keepCopy(draftA, 0, "Friday", savedAt);
    localStorage.setItem(OPEN_DRAFT_KEY, JSON.stringify({ id: draftA, at: savedAt }));
    localStorage.setItem(LAST_HOST_KEY, JSON.stringify({ hostName: "Home Mac" }));
    localStorage.setItem("kinglet.theme", "dark");
    await forgetDevice();
    expect(localStorage.getItem(DRAFT_COPIES_KEY)).toBeNull();
    expect(localStorage.getItem(OPEN_DRAFT_KEY)).toBeNull();
    expect(localStorage.getItem(LAST_HOST_KEY)).toBeNull();
    expect(localStorage.getItem("kinglet.theme")).toBe("dark");
  });
});

describe("naming this device", () => {
  const platform = (userAgent: string, touchPoints: number): Platform => ({
    userAgent,
    touchPoints,
    installed: true,
    appleStandalone: true,
    secure: true,
  });

  it.each([
    ["an iPhone", iPhone, 5, "this iPhone"],
    [
      "an iPad",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
      5,
      "this iPad",
    ],
    [
      "a Mac",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
      0,
      "this Mac",
    ],
    [
      "anything else",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
      0,
      "this device",
    ],
  ] as const)("calls %s %s", (_name, userAgent, touchPoints, place) => {
    expect(devicePlace(platform(userAgent, touchPoints))).toBe(place);
  });
});
