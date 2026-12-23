import { RegistryContext, scheduleTask, useAtomValue } from "@effect/atom-react";
import {
  DRAFT_UNCERTAIN_MESSAGE,
  DraftError,
  DraftSendError,
  type AccountId,
  type DraftId,
  type DraftSaved,
  type DraftSaveInput,
  type MailboxId,
  type MessageDetail,
  type MessageId,
  type SavedDraft,
} from "@kinglet/contracts";
import { Effect } from "effect";
import { AsyncResult, AtomRegistry, type Atom } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposeDialog, NOT_SAVED_YET } from "../src/components/mail/ComposeDialog.tsx";
import { DraftList, recipientsText } from "../src/components/mail/DraftList.tsx";
import { Sidebar } from "../src/components/mail/Sidebar.tsx";
import { AppShell } from "../src/components/shell/AppShell.tsx";
import { useReopenDraft } from "../src/hooks/useDrafts.ts";
import { useMessageActions } from "../src/hooks/useMessageActions.ts";
import { OPEN_DRAFT_KEY } from "../src/lib/drafts.ts";
import { formatListDate } from "../src/lib/format.ts";
import { MAILBOXES_HASH } from "../src/lib/history.ts";
import { ENDED_NOTICE, continuingNotice, draftToReopen } from "../src/state/drafts.ts";
import {
  composeAtom,
  draftAtom,
  draftsAtom,
  listViewAtom,
  messageDetailAtom,
  noticeAtom,
  selectedMessageIdAtom,
  type ComposeState,
} from "../src/state/mail.ts";
import { savedAt, savedDraft, summaryOf, type FakeDrafts } from "./support/drafts.ts";
import { resetViewport, setViewport, viewports, type Viewport } from "./support/viewport.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const drafts = vi.hoisted(() => ({ fake: null as FakeDrafts | null }));

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const support = await import("./support/drafts.ts");
  drafts.fake = support.fakeDrafts();
  return {
    ...original,
    ...support.draftAtoms(drafts.fake),
    accountsAtom: Atom.make(
      AsyncResult.success([
        {
          id: "acc-1",
          email: "jane@example.com",
          displayName: "Jane Doe",
          signature: "",
          color: null,
          preset: "custom",
          auth: { _tag: "password" },
          syncStatus: { _tag: "idle" },
        },
      ]),
    ),
  };
});

vi.mock("../src/components/shell/EnvironmentStatus.tsx", () => ({
  EnvironmentStatus: () => null,
}));
vi.mock("../src/components/shell/NotificationToggle.tsx", () => ({
  NotificationToggle: () => null,
}));

const fake = () => drafts.fake!;

const draftA = "6f1c2a3e-1b2c-4d5e-8f90-123456789abc" as DraftId;
const draftB = "0b9d7c6e-5f4a-4b3c-9d2e-abcdef012345" as DraftId;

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

let container: HTMLDivElement;
let root: Root;
let registry: AtomRegistry.AtomRegistry;

beforeEach(() => {
  fake().reset();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  vi.setSystemTime(new Date("2026-12-19T14:40:00.000Z"));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  resetViewport();
  window.history.replaceState(null, "", "/");
});

const render = (
  node: React.ReactNode,
  options: {
    readonly viewport?: Viewport;
    readonly values?: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]>;
  } = {},
) => {
  setViewport(options.viewport ?? viewports.desktop);
  registry = AtomRegistry.make({ initialValues: options.values ?? [], scheduleTask });
  act(() =>
    root.render(<RegistryContext.Provider value={registry}>{node}</RegistryContext.Provider>),
  );
};

const openCompose = (state: ComposeState = reply, viewport?: Viewport) =>
  render(<ComposeDialog />, {
    values: [[composeAtom, state]],
    ...(viewport === undefined ? {} : { viewport }),
  });

const messageBody = () =>
  document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');

const typeInto = (element: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(() => {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

const typeText = (text: string) => typeInto(messageBody()!, `${text}${reply.text}`);

const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

const status = () => document.querySelector("[data-draft-status]")?.textContent ?? null;

const storedDraft = (id: DraftId) =>
  draftAtom(id) as unknown as Atom.Writable<AsyncResult.AsyncResult<SavedDraft | null>>;

const notice = () => registry.get(noticeAtom)?.text ?? null;

const buttonWith = (text: string) =>
  [...document.querySelectorAll("button")].filter((button) => button.textContent === text).at(-1);

const click = (text: string) =>
  act(async () => {
    buttonWith(text)?.click();
    await vi.advanceTimersByTimeAsync(0);
  });

const gate = () => {
  let open: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { ready, open: () => open() };
};

const savedAnswer =
  (saved: Partial<DraftSaved>) =>
  (input: DraftSaveInput): Effect.Effect<DraftSaved> =>
    Effect.succeed({ id: input.id, version: 1, updatedAt: savedAt, copy: null, ...saved });

describe("saving while typing", () => {
  it("saves 1 second after typing stops and shows Saving… and Saved", async () => {
    const answer = gate();
    fake().saveAnswers.push((input) =>
      Effect.promise(() => answer.ready).pipe(Effect.andThen(savedAnswer({})(input))),
    );
    openCompose();
    typeText("Friday works");
    await wait(999);
    expect(fake().saves).toEqual([]);
    await wait(1);
    expect(fake().saves).toHaveLength(1);
    expect(fake().saves[0]).toMatchObject({
      baseVersion: 0,
      content: {
        accountId: "acc-1",
        to: "Bob Smith <bob@example.com>",
        subject: "Re: Lunch on Friday?",
        text: `Friday works${reply.text}`,
        replyToMessageId: "m1",
        replyHeaders: { messageIdHeader: "<a@example.com>", references: [] },
      },
    });
    expect(status()).toBe("Saving…");
    await act(async () => {
      answer.open();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(status()).toBe("Saved");
  });

  it("saves at least every 5 seconds while the user keeps typing", async () => {
    openCompose();
    for (let index = 1; index <= 12; index++) {
      typeText(`Friday ${index}`);
      await wait(500);
    }
    expect(fake().saves).toHaveLength(1);
    expect(fake().saves[0]!.content.text).toBe(`Friday 10${reply.text}`);
  });

  it("makes no draft for a reply that was opened and closed untouched", async () => {
    openCompose();
    await wait(10_000);
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(messageBody()).toBeNull();
    expect(fake().saves).toEqual([]);
    expect(notice()).toBeNull();
    expect(localStorage.getItem(OPEN_DRAFT_KEY)).toBeNull();
  });

  it("keeps the draft id across a layout switch without a second save", async () => {
    openCompose(reply, viewports.padPortrait);
    typeText("Friday works");
    await wait(1_000);
    expect(fake().saves).toHaveLength(1);
    const id = fake().saves[0]!.id;
    act(() => setViewport(viewports.padLandscape));
    await wait(6_000);
    expect(fake().saves).toHaveLength(1);
    expect(registry.get(composeAtom)?.draftId).toBe(id);
    typeText("Friday works at noon");
    await wait(1_000);
    expect(fake().saves).toHaveLength(2);
    expect(fake().saves[1]).toMatchObject({ id, baseVersion: 1 });
  });

  it("saves at once when the page is hidden and on pagehide", async () => {
    openCompose();
    typeText("Friday");
    const visibility = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState");
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
    });
    Reflect.deleteProperty(document, "visibilityState");
    expect(visibility).toBeDefined();
    expect(fake().saves).toHaveLength(1);
    typeText("Friday works");
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fake().saves).toHaveLength(2);
    expect(fake().saves[1]).toMatchObject({ baseVersion: 1 });
  });

  it("keeps one save in flight and sends the newest text after it", async () => {
    const answer = gate();
    fake().saveAnswers.push((input) =>
      Effect.promise(() => answer.ready).pipe(Effect.andThen(savedAnswer({})(input))),
    );
    openCompose();
    typeText("Friday");
    await wait(1_000);
    typeText("Friday works");
    await wait(6_000);
    expect(fake().saves).toHaveLength(1);
    await act(async () => {
      answer.open();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fake().saves).toHaveLength(2);
    expect(fake().saves[1]).toMatchObject({
      baseVersion: 1,
      content: { text: `Friday works${reply.text}` },
    });
  });

  it("flushes pending drafts through window.kinglet.flushDrafts", async () => {
    openCompose();
    typeText("Friday");
    expect(fake().saves).toEqual([]);
    await act(async () => {
      await window.kinglet?.flushDrafts?.();
    });
    expect(fake().saves).toHaveLength(1);
    expect(status()).toBe("Saved");
  });
});

describe("status line", () => {
  it("says Not saved yet while the host does not answer and retries", async () => {
    fake().saveAnswers.push(() => Effect.fail(new Error("socket closed")));
    openCompose();
    typeText("Friday");
    await wait(1_000);
    expect(status()).toBe("Not saved yet · retrying");
    expect(messageBody()?.value).toBe(`Friday${reply.text}`);
    await wait(1_000);
    expect(fake().saves).toHaveLength(2);
    expect(fake().saves[1]).toMatchObject({ baseVersion: 0 });
    expect(status()).toBe("Saved");
  });

  it("repeats an unanswered save exactly before saving newer text", async () => {
    fake().saveAnswers.push(
      () => Effect.fail(new Error("socket closed")),
      savedAnswer({ version: 1 }),
      savedAnswer({ version: 2 }),
    );
    openCompose();
    typeText("Friday");
    await wait(1_000);
    typeText("Friday works");
    await wait(1_000);
    expect(fake().saves.map((save) => [save.baseVersion, save.content.text])).toEqual([
      [0, `Friday${reply.text}`],
      [0, `Friday${reply.text}`],
      [1, `Friday works${reply.text}`],
    ]);
    expect(notice()).toBeNull();
    expect(status()).toBe("Saved");
  });

  it("says on close when the draft is not saved yet", async () => {
    fake().saveAnswers.push(() => Effect.fail(new Error("socket closed")));
    openCompose();
    typeText("Friday");
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(messageBody()).toBeNull();
    expect(notice()).toBe(NOT_SAVED_YET);
    await wait(1_000);
    expect(fake().saves).toHaveLength(2);
  });

  it("says why a save was refused and keeps the text", async () => {
    fake().saveAnswers.push(() =>
      Effect.fail(
        new DraftError({
          reason: "tooLarge",
          message: "This draft is too long to save (over 256 KB)",
        }),
      ),
    );
    openCompose();
    typeText("Friday");
    await wait(1_000);
    expect(status()).toBe("Not saved: This draft is too long to save (over 256 KB)");
    expect(messageBody()?.value).toBe(`Friday${reply.text}`);
  });
});

describe("copies", () => {
  it.each([
    ["changed", "Changed on Home Mac meanwhile. Your text is kept as a separate draft."],
    ["sent", "This draft was sent from Home Mac. Your text is kept as a new draft."],
    ["discarded", "This draft was deleted on Home Mac. Your text is kept as a new draft."],
  ] as const)("continues in the copy after a %s draft and says so", async (reason, text) => {
    fake().saveAnswers.push(
      savedAnswer({
        id: draftB,
        version: 1,
        copy: { of: draftA, reason, on: "Home Mac", at: savedAt },
      }),
    );
    openCompose({ ...reply, draftId: draftA });
    typeText("Friday");
    await wait(1_000);
    expect(fake().saves[0]!.id).toBe(draftA);
    expect(notice()).toBe(text);
    expect(registry.get(composeAtom)?.draftId).toBe(draftB);
    typeText("Friday works");
    await wait(1_000);
    expect(fake().saves[1]).toMatchObject({ id: draftB, baseVersion: 1 });
  });
});

describe("changes from another device", () => {
  it("takes a newer version silently while nothing is unsaved", async () => {
    openCompose();
    typeText("Friday");
    await wait(1_000);
    const id = fake().saves[0]!.id;
    act(() =>
      registry.set(
        storedDraft(id),
        AsyncResult.success(
          savedDraft({
            id,
            version: 2,
            text: `Friday works at noon${reply.text}`,
            updatedOn: "Jane's iPhone",
          }),
        ),
      ),
    );
    expect(messageBody()?.value).toBe(`Friday works at noon${reply.text}`);
    expect(status()).toMatch(/^Updated on Jane's iPhone · /);
    await wait(6_000);
    expect(fake().saves).toHaveLength(1);
    typeText("Friday works at 12:30");
    await wait(1_000);
    expect(fake().saves[1]).toMatchObject({ id, baseVersion: 2 });
  });

  it("closes when the draft ended elsewhere", async () => {
    openCompose();
    typeText("Friday");
    await wait(1_000);
    const id = fake().saves[0]!.id;
    act(() => registry.set(storedDraft(id), AsyncResult.success(null)));
    expect(messageBody()).toBeNull();
    expect(notice()).toBe(ENDED_NOTICE);
  });
});

const bobDraft = savedDraft({ id: draftA });
const forwardCopy = savedDraft({
  id: draftB,
  to: "",
  subject: "",
  text: "Have a look\n\n---------- Forwarded message ----------\nHello",
  replyToMessageId: null,
  replyHeaders: null,
  updatedOn: "Home Mac",
  copy: { of: draftA, reason: "changed", on: "Jane's iPhone", at: savedAt },
  sendUncertain: true,
});

describe("Drafts list", () => {
  it("lists each draft with its recipients, subject, own text, kind and device", () => {
    render(<DraftList onShowFolders={vi.fn()} />, {
      values: [[draftsAtom, AsyncResult.success([summaryOf(bobDraft), summaryOf(forwardCopy)])]],
    });
    const rows = [...document.querySelectorAll("li")].map((row) => row.textContent ?? "");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("Bob Smith");
    expect(rows[0]).toContain("Re: Lunch on Friday?");
    expect(rows[0]).toContain("Friday works");
    expect(rows[0]).not.toContain("Can we move lunch");
    expect(rows[0]).toContain(`Jane's iPhone · ${formatListDate(savedAt)}`);
    expect(rows[0]).toContain("Reply");
    expect(rows[1]).toContain("No recipients");
    expect(rows[1]).toContain("(no subject)");
    expect(rows[1]).toContain("Copy from Home Mac");
    expect(rows[1]).toContain("Sending stopped");
    expect(rows[1]).toContain("Have a look");
    expect(rows[1]).not.toContain("Reply");
  });

  it("shows half-typed recipients as typed", () => {
    expect(recipientsText("Bob Smith <bob@example.com>, carol@")).toBe("Bob Smith, carol@");
    expect(recipientsText(" ")).toBe("No recipients");
  });

  it("opens a draft in the dialog and asks before deleting one", async () => {
    fake().stored.set(draftA, bobDraft);
    render(
      <>
        <DraftList onShowFolders={vi.fn()} />
        <ComposeDialog />
      </>,
      { values: [[draftsAtom, AsyncResult.success([summaryOf(bobDraft)])]] },
    );
    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-draft="${draftA}"]`)?.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fake().gets).toEqual([draftA]);
    expect(messageBody()?.value).toBe(bobDraft.text);
    expect(registry.get(composeAtom)?.draftId).toBe(draftA);
    await wait(6_000);
    expect(fake().saves).toEqual([]);
    act(() => registry.set(composeAtom, null));
    await click("Delete");
    expect(document.body.textContent).toContain("Delete this draft?");
    expect(fake().discards).toEqual([]);
    await click("Delete draft");
    expect(fake().discards).toEqual([draftA]);
  });

  it("is a Mailboxes entry on a phone and opens a draft in the compose sheet", async () => {
    fake().stored.set(draftA, bobDraft);
    window.history.replaceState(null, "", MAILBOXES_HASH);
    function Phone() {
      const listView = useAtomValue(listViewAtom);
      return (
        <>
          <AppShell
            sidebar={(navigate) => (
              <Sidebar onCompose={() => {}} onNavigate={() => navigate("list")} />
            )}
            list={(navigate) =>
              listView === "drafts" ? (
                <DraftList onShowFolders={() => navigate("sidebar")} />
              ) : (
                <p>Inbox</p>
              )
            }
            reader={() => null}
            assistant={() => null}
            assistantOpen={false}
          />
          <ComposeDialog />
        </>
      );
    }
    render(<Phone />, {
      viewport: viewports.phonePortrait,
      values: [[draftsAtom, AsyncResult.success([summaryOf(bobDraft), summaryOf(forwardCopy)])]],
    });
    const entry = buttonWith("Drafts2");
    expect(entry).toBeDefined();
    await act(async () => {
      entry?.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(registry.get(listViewAtom)).toBe("drafts");
    expect(buttonWith("Delete")).toBeUndefined();
    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-draft="${draftA}"]`)?.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.querySelector('[data-sheet="compose"]')).not.toBeNull();
    expect(messageBody()?.value).toBe(bobDraft.text);
    expect(buttonWith("Delete draft")).toBeDefined();
  });
});

const original = (id: MessageId): MessageDetail => ({
  summary: {
    id,
    accountId: "acc-1" as AccountId,
    mailboxId: "box-1" as MailboxId,
    subject: "Lunch on Friday?",
    from: [{ name: "Bob Smith", address: "bob@example.com" }],
    to: [{ name: "Jane Doe", address: "jane@example.com" }],
    cc: [],
    date: "2026-12-18T09:12:00.000Z" as MessageDetail["summary"]["date"],
    flags: { seen: true, flagged: false, answered: false, draft: false },
    hasAttachments: false,
    snippet: "",
    size: 1,
  },
  messageIdHeader: "<a@example.com>",
  inReplyTo: null,
  references: [],
  replyTo: [],
  text: "Can we move lunch to Friday?",
  html: null,
  attachments: [],
  unsubscribe: null,
});

function ReplyHarness() {
  const actions = useMessageActions();
  return (
    <>
      <button type="button" onClick={() => void actions.reply("reply")}>
        Open reply
      </button>
      <button type="button" onClick={() => void actions.reply("forward")}>
        Open forward
      </button>
      <ComposeDialog />
    </>
  );
}

describe("continuing a reply", () => {
  const replyTo = async (messageId: MessageId, draft: SavedDraft, button = "Open reply") => {
    fake().stored.set(draft.id, draft);
    render(<ReplyHarness />, {
      values: [
        [selectedMessageIdAtom, messageId],
        [messageDetailAtom(messageId), AsyncResult.success(original(messageId))],
        [draftsAtom, AsyncResult.success([summaryOf(draft)])],
      ],
    });
    await click(button);
  };

  it("opens the existing draft by the message's row id", async () => {
    await replyTo("m1" as MessageId, bobDraft);
    expect(fake().gets).toEqual([draftA]);
    expect(messageBody()?.value).toBe(bobDraft.text);
    expect(registry.get(composeAtom)?.draftId).toBe(draftA);
    expect(notice()).toBe(continuingNotice(bobDraft));
  });

  it("opens the existing draft by Message-ID after the original moved", async () => {
    await replyTo("m9" as MessageId, bobDraft);
    expect(fake().gets).toEqual([draftA]);
    expect(messageBody()?.value).toBe(bobDraft.text);
  });

  it("starts a new draft for Forward", async () => {
    await replyTo("m1" as MessageId, bobDraft, "Open forward");
    expect(fake().gets).toEqual([]);
    expect(registry.get(composeAtom)?.draftId ?? null).toBeNull();
    expect(registry.get(composeAtom)?.subject).toBe("Fwd: Lunch on Friday?");
  });
});

describe("sending a draft", () => {
  it("says Message sent when a send whose answer was lost is repeated", async () => {
    fake().sendAnswers.push(() => Effect.fail(new Error("socket closed")));
    openCompose({ ...reply, draftId: draftA });
    await click("Send");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Sending failed. Check your connection and try again.",
    );
    expect(messageBody()).not.toBeNull();
    await click("Send");
    expect(fake().sends).toHaveLength(2);
    expect(fake().sends[1]).toMatchObject({ id: draftA, content: fake().sends[0]!.content });
    expect(fake().sends[0]).toMatchObject({ id: draftA, baseVersion: 0 });
    expect(notice()).toBe("Message sent");
    expect(messageBody()).toBeNull();
    expect(localStorage.getItem(OPEN_DRAFT_KEY)).toBeNull();
  });
});

describe("a send that fails", () => {
  it("saves the newer text when a send gets no answer", async () => {
    fake().sendAnswers.push(() => Effect.fail(new Error("socket closed")));
    openCompose({ ...reply, draftId: draftA });
    typeText("Friday");
    await wait(1_000);
    typeText("Friday works");
    await click("Send");
    expect(fake().saves.map((save) => [save.baseVersion, save.content.text])).toEqual([
      [0, `Friday${reply.text}`],
      [1, `Friday works${reply.text}`],
    ]);
    expect(status()).toBe("Saved");
  });

  it("says Not saved yet while the save after a failed send gets no answer", async () => {
    fake().sendAnswers.push(() => Effect.fail(new Error("socket closed")));
    fake().saveAnswers.push(() => Effect.fail(new Error("socket closed")));
    openCompose({ ...reply, draftId: draftA });
    typeText("Friday works");
    await click("Send");
    expect(status()).toBe("Not saved yet · retrying");
  });

  it("keeps the Check Sent warning after a later send fails before DATA", async () => {
    const uncertain = savedDraft({ id: draftA, sendUncertain: true });
    fake().stored.set(draftA, uncertain);
    fake().sendAnswers.push(() =>
      Effect.fail(
        new DraftSendError({
          reason: "auth",
          message: "The outgoing mail server rejected the username or password",
          invalid: [],
          saved: { id: draftA, version: 1, updatedAt: savedAt, copy: null },
        }),
      ),
    );
    render(
      <>
        <DraftList onShowFolders={vi.fn()} />
        <ComposeDialog />
      </>,
      { values: [[draftsAtom, AsyncResult.success([summaryOf(uncertain)])]] },
    );
    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-draft="${draftA}"]`)?.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.body.textContent).toContain(DRAFT_UNCERTAIN_MESSAGE);
    await click("Send");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "The outgoing mail server rejected the username or password",
    );
    expect(document.body.textContent).toContain(DRAFT_UNCERTAIN_MESSAGE);
  });
});

function Restart() {
  useReopenDraft();
  return <ComposeDialog />;
}

describe("reopening after a restart", () => {
  const remembered = (hoursAgo: number) =>
    localStorage.setItem(
      OPEN_DRAFT_KEY,
      JSON.stringify({
        id: draftA,
        at: new Date(Date.now() - hoursAgo * 60 * 60 * 1_000).toISOString(),
      }),
    );

  it("remembers the open draft once it is saved and forgets it on close", async () => {
    openCompose();
    typeText("Friday");
    expect(localStorage.getItem(OPEN_DRAFT_KEY)).toBeNull();
    await wait(1_000);
    const id = fake().saves[0]!.id;
    expect(JSON.parse(localStorage.getItem(OPEN_DRAFT_KEY)!)).toMatchObject({ id });
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(localStorage.getItem(OPEN_DRAFT_KEY)).toBeNull();
  });

  it("opens compose with the draft within 24 hours", async () => {
    remembered(23);
    fake().stored.set(draftA, bobDraft);
    render(<Restart />);
    await wait(0);
    expect(fake().gets).toEqual([draftA]);
    expect(messageBody()?.value).toBe(bobDraft.text);
  });

  it("does not reopen after 24 hours and forgets the draft", async () => {
    remembered(25);
    fake().stored.set(draftA, bobDraft);
    render(<Restart />);
    await wait(0);
    expect(fake().gets).toEqual([]);
    expect(messageBody()).toBeNull();
    expect(localStorage.getItem(OPEN_DRAFT_KEY)).toBeNull();
  });

  it("forgets a draft that ended meanwhile", async () => {
    remembered(1);
    render(<Restart />);
    await wait(0);
    expect(fake().gets).toEqual([draftA]);
    expect(messageBody()).toBeNull();
    expect(draftToReopen()).toBeNull();
  });
});
