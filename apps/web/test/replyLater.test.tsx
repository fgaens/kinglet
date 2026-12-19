import type {
  AccountId,
  IsoDateTime,
  MailboxId,
  MessageDetail,
  MessageId,
  MessageTriage,
  ReplyLaterDraft,
  ReplyLaterEntry,
  ReplyLaterId,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retarget, summaryText } from "../src/components/mail/FocusReply.tsx";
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
import { scopeKeys } from "../src/state/mail.ts";
import {
  entryIds,
  pileMessageIds,
  replyCandidates,
  rowReplyLater,
} from "../src/state/replyLater.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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
