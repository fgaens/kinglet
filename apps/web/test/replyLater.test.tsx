import { RegistryContext, scheduleTask } from "@effect/atom-react";
import type {
  AccountId,
  DraftId,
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
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FocusReply,
  KEPT_NOTICE,
  retarget,
  summaryText,
} from "../src/components/mail/FocusReply.tsx";
import {
  DraftBadge,
  ReplyLaterStrip,
  ReplyLaterToggle,
  scopeTitle,
} from "../src/components/mail/MessageList.tsx";
import { draftStatusText } from "../src/components/mail/ReplyLaterBar.tsx";
import { sameScope } from "../src/components/mail/Sidebar.tsx";
import { addedText } from "../src/hooks/useReplyLater.ts";
import {
  composeFor,
  currentId,
  finished,
  progressLabel,
  record,
  settle,
  startFocus,
  summary,
} from "../src/lib/focusReply.ts";
import { providersAtom } from "../src/state/agents.ts";
import {
  accountsAtom,
  draftsAtom,
  messageDetailAtom,
  noticeAtom,
  scopeKeys,
} from "../src/state/mail.ts";
import {
  entryIds,
  focusReplyAtom,
  pileMessageIds,
  replyCandidates,
  replyLaterAtom,
  rowReplyLater,
} from "../src/state/replyLater.ts";
import { savedDraft, summaryOf, type FakeDrafts } from "./support/drafts.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const drafts = vi.hoisted(() => ({ fake: null as FakeDrafts | null }));

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const support = await import("./support/drafts.ts");
  drafts.fake = support.fakeDrafts();
  return { ...original, ...support.draftAtoms(drafts.fake) };
});

vi.mock("../src/state/replyLater.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/replyLater.ts")>();
  const { Effect } = await import("effect");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    ...original,
    replyLaterAtom: Atom.make(AsyncResult.success<ReadonlyArray<ReplyLaterEntry>>([])),
    cancelDraftsAtom: Atom.fn(() => Effect.void),
    removeFromReplyLaterAtom: Atom.fn(() => Effect.void),
  };
});

const fake = () => drafts.fake!;

const at = "2026-12-13T09:00:00.000Z" as IsoDateTime;
const bob = { name: "Bob Doe", address: "bob@example.com" };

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

const ids = ["r1", "r2", "r3"].map((id) => id as ReplyLaterId);
const [r1, r2, r3] = ids as [ReplyLaterId, ReplyLaterId, ReplyLaterId];

const draft = (overrides: Partial<ReplyLaterDraft>): ReplyLaterDraft => ({
  status: "ready",
  text: "Friday works.",
  error: null,
  provider: "claude",
  updatedAt: at,
  stale: false,
  ...overrides,
});

const entry = (overrides: Partial<ReplyLaterEntry>): ReplyLaterEntry => ({
  id: r1,
  accountId: "a1" as AccountId,
  addedAt: at,
  messageId: "m1" as MessageId,
  subject: "Lunch on Friday?",
  from: [bob],
  date: at,
  snippet: "",
  unread: true,
  messageIds: ["m1" as MessageId],
  snoozedUntil: null,
  draft: null,
  ...overrides,
});

describe("Focus & Reply navigation", () => {
  it("walks the snapshot and records each outcome", () => {
    const all = new Set(ids);
    let state = startFocus(ids);
    expect(progressLabel(state)).toBe("1 of 3");
    state = record(state, "sent", new Set([r2, r3]));
    expect(currentId(state)).toBe(r2);
    state = record(state, "skipped", new Set([r2, r3]));
    expect(progressLabel(state)).toBe("3 of 3");
    state = record(state, "done", all);
    expect(finished(state)).toBe(true);
    expect(progressLabel(state)).toBeNull();
    expect(summary(state)).toEqual({ sent: 1, skipped: 1, done: 1, snoozed: 0 });
    expect(summaryText(summary(state))).toBe("1 replied · 1 done without reply · 1 skipped");
  });

  it("skips conversations that left the pile meanwhile", () => {
    const state = startFocus(ids);
    expect(settle(state, new Set([r1, r2, r3]))).toBe(state);
    const settled = settle(state, new Set([r3]));
    expect(currentId(settled)).toBe(r3);
    expect(progressLabel(settled)).toBe("3 of 3");
    expect(finished(record(settled, "snoozed", new Set([r3])))).toBe(true);
    expect(finished(settle(state, new Set()))).toBe(true);
  });

  it("starts from the waiting entries only", () => {
    expect(
      entryIds([entry({ id: r1 }), entry({ id: r2, snoozedUntil: at }), entry({ id: r3 })]),
    ).toEqual([r1, r3]);
  });
});

const detail: MessageDetail = {
  summary: {
    id: "m1" as MessageId,
    accountId: "a1" as AccountId,
    mailboxId: "b1" as MailboxId,
    subject: "Lunch on Friday?",
    from: [bob],
    to: [{ name: "Jane Doe", address: "jane@example.com" }],
    cc: [{ name: "", address: "carol@example.com" }],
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

describe("composeFor", () => {
  const account = { id: "a1" as AccountId, email: "jane@example.com", signature: "" };

  it("starts with the AI draft above the quote and switches recipients per mode", () => {
    const reply = composeFor(detail, account, "reply", "Noon works.");
    expect(reply).toMatchObject({
      to: "Bob Doe <bob@example.com>",
      cc: "",
      subject: "Re: Lunch on Friday?",
      replyToMessageId: "m1",
    });
    expect(reply.text.startsWith("Noon works.\n\nOn ")).toBe(true);
    expect(reply.text).toContain("> Shall we meet at noon?");
    const all = composeFor(detail, account, "replyAll", null);
    expect(all.cc).toBe("carol@example.com");
    expect(all.text.startsWith("\n\nOn ")).toBe(true);
  });

  it("puts the signature below the draft and above the quote", () => {
    const signed = { ...account, signature: "Jane Doe" };
    expect(
      composeFor(detail, signed, "reply", "Noon works.").text.startsWith(
        "Noon works.\n\n-- \nJane Doe\n\nOn ",
      ),
    ).toBe(true);
    expect(
      composeFor(detail, signed, "reply", null).text.startsWith("\n\n-- \nJane Doe\n\nOn "),
    ).toBe(true);
  });

  it("keeps typed text when a newer message arrives and refreshes an untouched reply", () => {
    const initial = composeFor(detail, account, "reply", null);
    const newer: MessageDetail = {
      ...detail,
      summary: {
        ...detail.summary,
        id: "m2" as MessageId,
        date: "2026-12-13T10:00:00.000Z" as IsoDateTime,
      },
      text: "Or Saturday?",
    };
    const next = composeFor(newer, account, "reply", null);
    expect(retarget(initial, initial, next)).toBe(next);
    expect(retarget(initial, { ...initial, replyToMessageId: "m9" as MessageId }, next)).toBe(next);
    const typed = { ...initial, text: `Friday is fine.${initial.text}` };
    expect(retarget(initial, typed, next)).toBeNull();
    expect(retarget(initial, { ...initial, cc: "carol@example.com" }, next)).toBeNull();
  });
});

describe("Reply later in the message list", () => {
  const triage = (category: MessageTriage["category"]): MessageTriage => ({
    messageId: "m1" as MessageId,
    category,
    reason: "",
    provider: "claude",
    triagedAt: at,
  });

  it("shows the row toggle state from the pile and the triage label", () => {
    const pile = pileMessageIds([entry({ messageIds: ["m1" as MessageId, "m0" as MessageId] })]);
    expect(rowReplyLater("m0" as MessageId, pile, undefined)).toBe("in");
    expect(rowReplyLater("m2" as MessageId, pile, triage("reply"))).toBe("suggested");
    expect(rowReplyLater("m2" as MessageId, pile, triage("read"))).toBe("out");
  });

  it("offers only reply-labelled messages that are not yet in the pile for add all", () => {
    const labels = new Map<string, MessageTriage>([
      ["m1", { ...triage("reply"), messageId: "m1" as MessageId }],
      ["m2", { ...triage("reply"), messageId: "m2" as MessageId }],
      ["m3", { ...triage("reply"), messageId: "m3" as MessageId }],
      ["m4", { ...triage("updates"), messageId: "m4" as MessageId }],
    ]);
    const messages = ["m1", "m2", "m3", "m4"].map((id) => ({ id: id as MessageId }));
    expect(replyCandidates(messages, labels, new Set(["m2" as MessageId]))).toEqual(["m1", "m3"]);
    expect(addedText(2, 2)).toBe("Added 2 to Reply later");
    expect(addedText(0, 1)).toBe("Already in Reply later");
  });

  it("renders the toggle for each state", () => {
    const onToggle = vi.fn();
    render(<ReplyLaterToggle state="suggested" selected={false} onToggle={onToggle} />);
    const add = container.querySelector("button");
    expect(add?.getAttribute("aria-label")).toBe("Add to Reply later");
    expect(add?.querySelector("svg")?.getAttribute("class")).not.toContain("opacity-0");
    act(() => add?.click());
    expect(onToggle).toHaveBeenCalledOnce();
    render(<ReplyLaterToggle state="out" selected={false} onToggle={onToggle} />);
    expect(container.querySelector("button svg")?.getAttribute("class")).toContain("opacity-0");
    render(<ReplyLaterToggle state="in" selected={false} onToggle={onToggle} />);
    const remove = container.querySelector("button");
    expect(remove?.getAttribute("aria-label")).toBe("Remove from Reply later");
    expect(remove?.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the Inbox strip only while something is waiting", () => {
    const onFocus = vi.fn();
    render(<ReplyLaterStrip count={0} onFocus={onFocus} />);
    expect(container.textContent).toBe("");
    render(<ReplyLaterStrip count={3} onFocus={onFocus} />);
    expect(container.textContent).toContain("3 waiting in Reply later");
    act(() => container.querySelector("button")?.click());
    expect(onFocus).toHaveBeenCalledOnce();
  });

  it("labels drafts and their progress", () => {
    render(<DraftBadge draft={draft({ status: "pending" })} />);
    expect(container.textContent).toBe("Drafting…");
    render(<DraftBadge draft={draft({ stale: true })} />);
    expect(container.textContent).toBe("Draft (older)");
    render(<DraftBadge draft={draft({ status: "failed", error: "Rate limited" })} />);
    expect(container.textContent).toBe("Draft failed");
    expect(container.querySelector("span")?.title).toBe("Rate limited");

    expect(draftStatusText([entry({})])).toBeNull();
    expect(
      draftStatusText([
        entry({ draft: draft({}) }),
        entry({ draft: draft({ status: "pending" }) }),
        entry({ draft: draft({ status: "pending" }) }),
        entry({ draft: draft({ status: "pending" }), snoozedUntil: at }),
      ]),
    ).toBe("Drafting 2 of 3…");
    expect(
      draftStatusText([entry({ draft: draft({}) }), entry({ draft: draft({ status: "failed" }) })]),
    ).toBe("1 draft ready, 1 failed");
  });

  it("names and keys the Reply later scope", () => {
    expect(scopeTitle({ _tag: "replyLater" })).toBe("Reply later");
    expect(sameScope({ _tag: "replyLater" }, { _tag: "replyLater" })).toBe(true);
    expect(sameScope({ _tag: "replyLater" }, { _tag: "allInboxes" })).toBe(false);
    expect(scopeKeys({ _tag: "replyLater" })).toEqual(["messages:replyLater"]);
  });
});

describe("Focus & Reply drafts", () => {
  const account = {
    id: "a1" as AccountId,
    email: "jane@example.com",
    displayName: "Jane Doe",
    signature: "",
    color: null,
    preset: "custom",
    auth: { _tag: "password" },
    syncStatus: { _tag: "idle" },
  };
  const draftA = "6f1c2a3e-1b2c-4d5e-8f90-123456789abc" as DraftId;
  const second = entry({
    id: r2,
    messageId: "m5" as MessageId,
    messageIds: ["m5" as MessageId],
    subject: "Quarterly report",
  });
  const newer: MessageDetail = {
    ...detail,
    summary: {
      ...detail.summary,
      id: "m2" as MessageId,
      date: "2026-12-13T10:00:00.000Z" as IsoDateTime,
    },
    messageIdHeader: "<saturday@example.com>",
    inReplyTo: "<lunch@example.com>",
    references: ["<lunch@example.com>"],
    text: "Or Saturday?",
  };
  const iphoneDraft = savedDraft({
    id: draftA,
    accountId: "a1" as AccountId,
    to: "Bob Doe <bob@example.com>",
    text: "Friday works for me\n\nOn Sun, Bob Doe wrote:\n> Shall we meet at noon?",
    replyHeaders: { messageIdHeader: "<lunch@example.com>", references: [] },
  });

  let registry: AtomRegistry.AtomRegistry;

  beforeEach(() => {
    fake().reset();
    localStorage.clear();
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    vi.setSystemTime(new Date("2026-12-19T14:40:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

  const open = async (
    options: {
      readonly entries?: ReadonlyArray<ReplyLaterEntry>;
      readonly saved?: ReadonlyArray<ReturnType<typeof savedDraft>>;
    } = {},
  ) => {
    for (const saved of options.saved ?? []) fake().stored.set(saved.id, saved);
    const entries = options.entries ?? [entry({}), second];
    const values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [
      [focusReplyAtom, startFocus(entries.map((item) => item.id))],
      [replyLaterAtom, AsyncResult.success(entries)],
      [accountsAtom, AsyncResult.success([account])],
      [providersAtom, AsyncResult.success([])],
      [draftsAtom, AsyncResult.success((options.saved ?? []).map(summaryOf))],
      [messageDetailAtom("m1" as MessageId), AsyncResult.success(detail)],
      [messageDetailAtom("m2" as MessageId), AsyncResult.success(newer)],
    ];
    registry = AtomRegistry.make({ initialValues: values, scheduleTask });
    registry.mount(messageDetailAtom("m2" as MessageId));
    render(
      <RegistryContext.Provider value={registry}>
        <FocusReply />
      </RegistryContext.Provider>,
    );
    await wait(0);
  };

  const body = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]');

  const type = (text: string) =>
    act(() => {
      const element = body()!;
      const value = `${text}${element.value}`;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        element,
        value,
      );
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });

  const click = (text: string) =>
    act(async () => {
      [...document.querySelectorAll("button")]
        .filter((button) => button.textContent?.trim() === text)
        .at(-1)
        ?.click();
      await vi.advanceTimersByTimeAsync(0);
    });

  const notice = () => registry.get(noticeAtom)?.text ?? null;

  const progress = () => document.querySelector('[aria-label="Progress"]')?.textContent ?? null;

  it("keeps the reply on Skip and moves on", async () => {
    await open();
    type("Let me check my calendar");
    await click("Skip");
    expect(fake().saves).toHaveLength(1);
    expect(fake().saves[0]).toMatchObject({
      baseVersion: 0,
      content: { accountId: "a1", replyToMessageId: "m1", to: "Bob Doe <bob@example.com>" },
    });
    expect(fake().saves[0]!.content.text.startsWith("Let me check my calendar")).toBe(true);
    expect(notice()).toBe(KEPT_NOTICE);
    expect(progress()).toBe("2 of 2");
    expect(fake().sends).toEqual([]);
  });

  it("makes no draft for an untouched reply", async () => {
    await open();
    await click("Skip");
    await wait(10_000);
    expect(fake().saves).toEqual([]);
    expect(notice()).toBeNull();
    expect(progress()).toBe("2 of 2");
  });

  it("closes on Exit without asking and keeps the reply", async () => {
    await open();
    type("Friday is fine.");
    await click("Exit");
    expect(document.body.textContent).not.toContain("Leave Focus & Reply?");
    expect(registry.get(focusReplyAtom)).toBeNull();
    expect(fake().saves).toHaveLength(1);
    expect(fake().saves[0]!.content.text.startsWith("Friday is fine.")).toBe(true);
    expect(notice()).toBe(KEPT_NOTICE);
  });

  it("sends the reply through its draft", async () => {
    await open();
    type("Friday is fine.");
    await wait(1_000);
    await click("Send");
    expect(fake().sends).toHaveLength(1);
    expect(fake().sends[0]).toMatchObject({
      id: fake().saves[0]!.id,
      baseVersion: 1,
      content: { replyToMessageId: "m1" },
    });
    expect(notice()).toBe("Message sent");
    expect(progress()).toBe("2 of 2");
  });

  it("starts from the reply written on the iPhone and offers the AI draft with a confirmation", async () => {
    await open({
      entries: [entry({ draft: draft({ text: "Noon works." }) }), second],
      saved: [iphoneDraft],
    });
    expect(fake().gets).toEqual([draftA]);
    expect(body()?.value).toBe(iphoneDraft.text);
    await click("Use draft");
    expect(document.body.textContent).toContain("Replace your text with the AI draft?");
    expect(body()?.value).toBe(iphoneDraft.text);
    await wait(10_000);
    expect(fake().saves).toEqual([]);
    await click("Skip");
    expect(notice()).toBe(KEPT_NOTICE);
    expect(fake().saves).toEqual([]);
  });

  it("finds the reply by Message-ID after the original moved and replies to the shown message", async () => {
    await open({ saved: [{ ...iphoneDraft, replyToMessageId: "m9" as MessageId }] });
    expect(fake().gets).toEqual([draftA]);
    expect(body()?.value).toBe(iphoneDraft.text);
    await wait(1_000);
    expect(fake().saves).toHaveLength(1);
    expect(fake().saves[0]).toMatchObject({
      id: draftA,
      baseVersion: 1,
      content: { replyToMessageId: "m1", text: iphoneDraft.text },
    });
  });

  it("saves the new reply target once when a newer message arrives", async () => {
    await open();
    type("Friday is fine.");
    await wait(1_000);
    expect(fake().saves).toHaveLength(1);
    const typed = body()!.value;
    act(() =>
      registry.set(
        replyLaterAtom as unknown as Atom.Writable<
          AsyncResult.AsyncResult<ReadonlyArray<ReplyLaterEntry>>
        >,
        AsyncResult.success([
          entry({
            messageId: "m2" as MessageId,
            messageIds: ["m1" as MessageId, "m2" as MessageId],
          }),
          second,
        ]),
      ),
    );
    await wait(1_000);
    expect(body()?.value).toBe(typed);
    await wait(10_000);
    expect(fake().saves).toHaveLength(2);
    expect(fake().saves[1]).toMatchObject({
      id: fake().saves[0]!.id,
      baseVersion: 1,
      content: {
        text: typed,
        replyToMessageId: "m2",
        replyHeaders: {
          messageIdHeader: "<saturday@example.com>",
          references: ["<lunch@example.com>"],
        },
      },
    });
  });
});
