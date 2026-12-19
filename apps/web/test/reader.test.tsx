import { RegistryContext, scheduleTask } from "@effect/atom-react";
import type {
  Account,
  AccountId,
  DeviceSession,
  IsoDateTime,
  MailboxId,
  MessageDetail,
  MessageId,
  MessageTriage,
  ReplyLaterDraft,
  ReplyLaterEntry,
  ReplyLaterId,
} from "@kinglet/contracts";
import { AsyncResult, AtomRegistry, type Atom } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Reader } from "../src/components/mail/Reader.tsx";
import { LONG_PRESS_MS } from "../src/hooks/useLongPress.ts";
import { useMessageActions, type MessageActions } from "../src/hooks/useMessageActions.ts";
import { deviceSessionAtom } from "../src/state/devices.ts";
import {
  accountsAtom,
  composeAtom,
  messageDetailAtom,
  selectedMessageIdAtom,
  triageAtom,
} from "../src/state/mail.ts";
import { replyLaterAtom } from "../src/state/replyLater.ts";
import { fakeActions } from "./support/fakeActions.ts";
import { resetViewport, setViewport, viewports } from "./support/viewport.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const calls = vi.hoisted(() => ({
  setFlags: [] as Array<unknown>,
  send: [] as Array<unknown>,
  peek: [] as Array<unknown>,
  peekAnswer: null as unknown,
}));

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const { Effect } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return {
    ...original,
    setFlagsAtom: Atom.fn((arg: unknown) => Effect.sync(() => void calls.setFlags.push(arg))),
    sendMailAtom: Atom.fn((arg: unknown) =>
      Effect.sync(() => {
        calls.send.push(arg);
        return { messageIdHeader: "<sent@example.com>", rejected: [] };
      }),
    ),
    peekMessageAtom: Atom.fn((arg: unknown) =>
      Effect.sync(() => {
        calls.peek.push(arg);
        return calls.peekAnswer;
      }),
    ),
  };
});

const at = "2026-12-18T09:12:00.000Z" as IsoDateTime;
const later = "2026-12-18T10:30:00.000Z" as IsoDateTime;
const jane = { name: "Jane Doe", address: "jane@example.com" };
const john = { name: "John Doe", address: "john@example.com" };
const m1 = "m1" as MessageId;
const m2 = "m2" as MessageId;

const message = (
  id: MessageId,
  overrides: Partial<MessageDetail["summary"]>,
  text: string,
): MessageDetail => ({
  summary: {
    id,
    accountId: "a1" as AccountId,
    mailboxId: "b1" as MailboxId,
    subject: "Lunch on Friday?",
    from: [jane],
    to: [john],
    cc: [],
    date: at,
    flags: { seen: false, flagged: false, answered: false, draft: false },
    hasAttachments: false,
    snippet: "",
    size: 1,
    ...overrides,
  },
  messageIdHeader: `<${id}@example.com>`,
  inReplyTo: null,
  references: [],
  replyTo: [],
  text,
  html: null,
  attachments: [],
  unsubscribe: null,
});

const lunch = message(m1, {}, "Can we move lunch to Friday?");
const followUp = message(
  m2,
  { subject: "Re: Lunch on Friday?", date: later },
  "Noon would suit me best.",
);

const account = {
  id: "a1" as AccountId,
  email: john.address,
  displayName: john.name,
  signature: "",
} as Account;

const triaged = (overrides: Partial<MessageTriage>): MessageTriage => ({
  messageId: m1,
  category: "reply",
  reason: "Jane asks to move lunch to Friday",
  provider: "claude",
  triagedAt: at,
  ...overrides,
});

const draft = (overrides: Partial<ReplyLaterDraft>): ReplyLaterDraft => ({
  status: "ready",
  text: "Friday works, see you at noon.",
  error: null,
  provider: "claude",
  updatedAt: at,
  stale: false,
  ...overrides,
});

const entry = (overrides: Partial<ReplyLaterEntry>): ReplyLaterEntry => ({
  id: "r1" as ReplyLaterId,
  accountId: "a1" as AccountId,
  addedAt: at,
  messageId: m1,
  subject: "Lunch on Friday?",
  from: [jane],
  date: at,
  snippet: "",
  unread: true,
  messageIds: [m1],
  snoozedUntil: null,
  draft: draft({}),
  ...overrides,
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

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  calls.setFlags.length = 0;
  calls.send.length = 0;
  calls.peek.length = 0;
  calls.peekAnswer = null;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetViewport();
  vi.useRealTimers();
});

function Harness() {
  const actions = useMessageActions();
  return <Reader actions={actions} onBack={() => undefined} onAsk={null} />;
}

const open = (options: {
  readonly triage?: ReadonlyArray<MessageTriage>;
  readonly entries?: ReadonlyArray<ReplyLaterEntry>;
  readonly device?: DeviceSession | null;
}) => {
  const values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [
    [selectedMessageIdAtom, m1],
    [messageDetailAtom(m1), AsyncResult.success(lunch)],
    [triageAtom, AsyncResult.success(options.triage ?? [])],
    [replyLaterAtom, AsyncResult.success(options.entries ?? [])],
    [accountsAtom, AsyncResult.success([account])],
    [deviceSessionAtom, options.device ?? null],
  ];
  const registry = AtomRegistry.make({ initialValues: values, scheduleTask });
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <Harness />
      </RegistryContext.Provider>,
    ),
  );
  return registry;
};

const text = () => container.textContent ?? "";

const card = () => container.querySelector("section[aria-label='Suggested reply']");

const reviewButton = () =>
  [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "Review and send",
  );

describe("triage line in the reader", () => {
  it("shows the label and the reason without hovering", () => {
    open({ triage: [triaged({})] });
    expect(text()).toContain("Needs reply · Jane asks to move lunch to Friday");
  });

  it("shows the label alone when the reason is empty", () => {
    open({ triage: [triaged({ category: "updates", reason: "" })] });
    expect(text()).toContain("Updates");
    expect(text()).not.toContain("·");
  });

  it("shows no line for a message triage has not labelled", () => {
    open({ triage: [triaged({ messageId: m2 })] });
    expect(text()).toContain("Can we move lunch to Friday?");
    expect(text()).not.toContain("Needs reply");
  });

  it("shows the same line on a paired device without the assistant", () => {
    open({ triage: [triaged({})], device: session });
    expect(text()).toContain("Needs reply · Jane asks to move lunch to Friday");
  });
});

describe("suggested reply in the reader", () => {
  it("shows a ready draft with Review and send", () => {
    open({ entries: [entry({})] });
    expect(card()?.textContent).toContain("Suggested reply");
    expect(card()?.textContent).toContain("Friday works, see you at noon.");
    expect(card()?.textContent).not.toContain("(older)");
    expect(reviewButton()).toBeDefined();
  });

  it("marks a stale draft as older", () => {
    open({ entries: [entry({ draft: draft({ stale: true }) })] });
    expect(card()?.textContent).toContain("(older)");
    expect(reviewButton()).toBeDefined();
  });

  it("says Drafting… without a button while the draft is pending", () => {
    open({ entries: [entry({ draft: draft({ status: "pending", text: "" }) })] });
    expect(card()?.textContent).toContain("Drafting…");
    expect(reviewButton()).toBeUndefined();
  });

  it("shows no card for a failed draft", () => {
    open({ entries: [entry({ draft: draft({ status: "failed", error: "Timed out" }) })] });
    expect(card()).toBeNull();
  });

  it("shows no card without a draft", () => {
    open({ entries: [entry({ draft: null })] });
    expect(card()).toBeNull();
  });

  it("shows no card when the conversation is not in Reply later", () => {
    open({ entries: [entry({ messageIds: [m2], messageId: m2 })] });
    expect(text()).toContain("Can we move lunch to Friday?");
    expect(card()).toBeNull();
  });

  it("clamps the draft to six lines", () => {
    const long = Array.from({ length: 9 }, (_, index) => `Line ${index + 1}`).join("\n");
    open({ entries: [entry({ draft: draft({ text: long }) })] });
    const body = [...(card()?.querySelectorAll("p") ?? [])].find((p) =>
      p.textContent?.startsWith("Line 1"),
    );
    expect(body?.className).toContain("line-clamp-6");
  });

  it("shows the card on a paired device without the assistant", () => {
    open({ entries: [entry({})], device: session });
    expect(card()?.textContent).toContain("Friday works, see you at noon.");
  });

  it("does not mark anything read by showing the card", () => {
    open({ triage: [triaged({})], entries: [entry({})] });
    expect(card()).not.toBeNull();
    expect(calls.setFlags).toEqual([]);
    expect(calls.peek).toEqual([]);
  });

  it("opens compose as a reply to the entry's target with the draft above the quote", async () => {
    calls.peekAnswer = followUp;
    const registry = open({
      entries: [entry({ messageId: m2, messageIds: [m1, m2], date: later })],
    });
    await act(async () => reviewButton()?.click());
    expect(calls.peek).toEqual([{ payload: { messageId: m2, markSeen: false } }]);
    const composed = registry.get(composeAtom);
    expect(composed).toMatchObject({
      accountId: "a1",
      to: "Jane Doe <jane@example.com>",
      subject: "Re: Lunch on Friday?",
      replyToMessageId: m2,
    });
    expect(composed?.text.startsWith("Friday works, see you at noon.\n\nOn ")).toBe(true);
    expect(composed?.text).toContain("> Noon would suit me best.");
    expect(calls.send).toEqual([]);
    expect(calls.setFlags).toEqual([]);
  });

  it("uses the opened message when it is the entry's target", async () => {
    const registry = open({ entries: [entry({})] });
    await act(async () => reviewButton()?.click());
    expect(calls.peek).toEqual([]);
    const composed = registry.get(composeAtom);
    expect(composed).toMatchObject({ replyToMessageId: m1, subject: "Re: Lunch on Friday?" });
    expect(composed?.text).toContain("> Can we move lunch to Friday?");
    expect(calls.send).toEqual([]);
  });
});

const newsletter = message(m1, { subject: "December news" }, "");

const showWith = (actions: MessageActions, detail: MessageDetail = lunch) => {
  const values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [
    [selectedMessageIdAtom, m1],
    [messageDetailAtom(m1), AsyncResult.success(detail)],
    [triageAtom, AsyncResult.success([])],
    [replyLaterAtom, AsyncResult.success([])],
    [accountsAtom, AsyncResult.success([account])],
    [deviceSessionAtom, null],
  ];
  const registry = AtomRegistry.make({ initialValues: values, scheduleTask });
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <Reader actions={actions} onBack={() => undefined} onAsk={null} />
      </RegistryContext.Provider>,
    ),
  );
};

const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);

const bar = () => container.querySelector<HTMLElement>('[role="toolbar"]');

const sheetLabels = () =>
  [...document.querySelectorAll<HTMLButtonElement>('[data-sheet="actions"] li button')].map(
    (item) => item.textContent?.trim(),
  );

const press = (element: Element, type: string) =>
  act(() => {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  });

const loadFrame = (contentWidth: number, frameWidth: number) => {
  const frame = container.querySelector("iframe")!;
  const inner = frame.contentDocument!;
  Object.defineProperty(inner.documentElement, "scrollWidth", {
    configurable: true,
    value: contentWidth,
  });
  Object.defineProperty(inner.documentElement, "clientWidth", {
    configurable: true,
    value: frameWidth,
  });
  act(() => {
    frame.dispatchEvent(new Event("load"));
  });
  return { frame, body: inner.body };
};

describe("compact reader", () => {
  it("shows Back and the subject on top and the actions at the bottom", () => {
    setViewport(viewports.phonePortrait);
    showWith(fakeActions());
    const header = container.querySelector("header")!;
    expect(header.querySelector('[aria-label="Back to Inbox"]')).not.toBeNull();
    expect(header.querySelector("h1")?.textContent).toBe("Lunch on Friday?");
    expect(button("Reply all (a)")).toBeNull();
    const labels = [...bar()!.querySelectorAll("button")].map((item) =>
      item.getAttribute("aria-label"),
    );
    expect(labels).toEqual(["Archive", "Delete", "Reply", "Add to Reply later", "More"]);
    expect(bar()!.className).toContain("pb-safe");
  });

  it("runs the bar's actions", () => {
    setViewport(viewports.phonePortrait);
    const actions = fakeActions();
    showWith(actions);
    act(() => button("Archive")!.click());
    act(() => button("Delete")!.click());
    act(() => button("Reply")!.click());
    act(() => button("Add to Reply later")!.click());
    expect(actions.archive).toHaveBeenCalledOnce();
    expect(actions.trash).toHaveBeenCalledOnce();
    expect(actions.reply).toHaveBeenCalledWith("reply");
    expect(actions.toggleReplyLater).toHaveBeenCalledOnce();
  });

  it("asks before deleting for good in the Trash", () => {
    setViewport(viewports.phonePortrait);
    const actions = fakeActions({ folderRole: "trash" });
    showWith(actions);
    act(() => button("Delete")!.click());
    expect(actions.trash).not.toHaveBeenCalled();
  });

  it("offers Reply all and Forward on a long press of Reply", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setViewport(viewports.phonePortrait);
    const actions = fakeActions();
    showWith(actions);
    const reply = button("Reply")!;
    press(reply, "pointerdown");
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    press(reply, "pointerup");
    press(reply, "click");
    expect(actions.reply).not.toHaveBeenCalled();
    expect(sheetLabels()).toEqual(["Reply all", "Forward"]);
    act(() =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-sheet="actions"] li button')]
        .find((item) => item.textContent === "Reply all")!
        .click(),
    );
    expect(actions.reply).toHaveBeenCalledWith("replyAll");
  });

  it("scales a wide HTML body down to the reader's width", () => {
    setViewport(viewports.phonePortrait);
    showWith(fakeActions(), {
      ...newsletter,
      html: '<table width="600"><tr><td>December news</td></tr></table>',
    });
    const { frame, body } = loadFrame(600, 358);
    expect(frame.style.width).toBe("1px");
    expect(frame.style.minWidth).toBe("100%");
    expect(Number(body.style.getPropertyValue("zoom"))).toBeCloseTo(358 / 600);
  });

  it("leaves a body that fits unscaled", () => {
    setViewport(viewports.phonePortrait);
    showWith(fakeActions(), { ...newsletter, html: "<p>December news</p>" });
    const { body } = loadFrame(358, 358);
    expect(body.style.getPropertyValue("zoom")).toBe("");
  });

  it("keeps today's toolbar and no zoom in a 1280px window", () => {
    setViewport(viewports.desktop);
    showWith(fakeActions(), {
      ...newsletter,
      html: '<table width="600"><tr><td>December news</td></tr></table>',
    });
    expect(button("Reply all (a)")).not.toBeNull();
    expect(button("More")).toBeNull();
    expect(container.querySelector('[aria-label="Back to messages"]')?.className).toContain(
      "md:hidden",
    );
    const { frame, body } = loadFrame(600, 358);
    expect(frame.style.width).toBe("");
    expect(body.style.getPropertyValue("zoom")).toBe("");
  });
});
