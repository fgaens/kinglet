import { RegistryContext, scheduleTask } from "@effect/atom-react";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  replyHeadersOf,
  type AccountId,
  type MailboxId,
  type MessageDetail,
  type MessageId,
  type ReplyMode,
} from "@kinglet/contracts";
import {
  ComposeDialog,
  ComposeForm,
  switchAccount,
} from "../src/components/mail/ComposeDialog.tsx";
import { useConnectionWatch } from "../src/hooks/useConnection.ts";
import { useMessageActions } from "../src/hooks/useMessageActions.ts";
import { composeFor } from "../src/lib/focusReply.ts";
import { composeAtom, messageDetailAtom, selectedMessageIdAtom } from "../src/state/mail.ts";
import { connectionStateAtom, type ConnectionState } from "../src/rpc/client.ts";
import { resetViewport, setViewport, viewports, type Viewport } from "./support/viewport.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const sent = vi.hoisted((): Array<unknown> => []);

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const { Effect } = await import("effect");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    ...original,
    accountsAtom: Atom.make(
      AsyncResult.success([
        { id: "acc-1", email: "jane@example.com", displayName: "Jane Doe", signature: "" },
        {
          id: "acc-2",
          email: "jane.doe@example.org",
          displayName: "",
          signature: "J. Doe\nExample BV",
        },
      ]),
    ),
    composeAtom: Atom.make({
      accountId: "acc-1",
      to: "bob@example.com",
      cc: "",
      bcc: "",
      subject: "Lunch on Friday?",
      text: "Friday works.",
      replyToMessageId: null,
    }),
    sendMailAtom: Atom.fn((arg: unknown) =>
      Effect.sync(() => {
        sent.push(arg);
        return { messageIdHeader: "<sent@example.com>", rejected: [] };
      }),
    ),
    reloadMailAtom: Atom.fn(() => Effect.void),
  };
});

vi.mock("../src/state/environment.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/environment.ts")>();
  const { Effect } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return { ...original, reloadEnvironmentAtom: Atom.fn(() => Effect.void) };
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  sent.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const field = (value: string) => {
  const input = [...document.querySelectorAll("input")].find(
    (candidate) => candidate.value === value,
  );
  if (input === undefined) throw new Error(`No field with ${value}`);
  return input;
};

const pressEnter = (input: HTMLInputElement) =>
  act(() => {
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    input.closest("form")?.requestSubmit();
  });

describe("compose", () => {
  it("sends only from the Send button, not on Enter in a single-line field", async () => {
    act(() => root.render(<ComposeDialog />));
    pressEnter(field("bob@example.com"));
    pressEnter(field("Lunch on Friday?"));
    expect(sent).toEqual([]);

    const send = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Send",
    );
    await act(async () => send?.click());
    expect(sent).toEqual([
      {
        payload: {
          draft: {
            accountId: "acc-1",
            to: [{ name: "", address: "bob@example.com" }],
            cc: [],
            bcc: [],
            subject: "Lunch on Friday?",
            text: "Friday works.",
            replyToMessageId: null,
          },
        },
      },
    ]);
  });

  it("swaps the signature when From changes and sends what the editor shows", async () => {
    act(() =>
      root.render(
        <ComposeForm
          initial={{
            accountId: "acc-1" as AccountId,
            to: "bob@example.com",
            cc: "",
            bcc: "",
            subject: "Lunch on Friday?",
            text: "Friday works.",
            replyToMessageId: null,
          }}
          onClose={vi.fn()}
        />,
      ),
    );
    const from = document.querySelector("select")!;
    const body = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;
    expect(body.value).toBe("Friday works.");
    const pick = (accountId: string) =>
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
        setter?.call(from, accountId);
        from.dispatchEvent(new Event("change", { bubbles: true }));
      });
    pick("acc-2");
    expect(body.value).toBe("Friday works.\n\n-- \nJ. Doe\nExample BV");
    pick("acc-1");
    expect(body.value).toBe("Friday works.");
    pick("acc-2");
    const send = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Send",
    );
    await act(async () => send?.click());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      payload: {
        draft: { accountId: "acc-2", text: "Friday works.\n\n-- \nJ. Doe\nExample BV" },
      },
    });
  });
});

const original = (
  id: MessageId,
  messageIdHeader: string,
  references: ReadonlyArray<string>,
): MessageDetail => ({
  summary: {
    id,
    accountId: "acc-1" as AccountId,
    mailboxId: "box-1" as MailboxId,
    subject: "Lunch on Friday?",
    from: [{ name: "Bob", address: "bob@example.com" }],
    to: [
      { name: "Jane Doe", address: "jane@example.com" },
      { name: "Carol", address: "carol@example.com" },
    ],
    cc: [],
    date: "2026-12-18T09:12:00.000Z" as MessageDetail["summary"]["date"],
    flags: { seen: true, flagged: false, answered: false, draft: false },
    hasAttachments: false,
    snippet: "",
    size: 1,
  },
  messageIdHeader,
  inReplyTo: null,
  references,
  replyTo: [],
  text: "Can we move lunch to Friday?",
  html: null,
  attachments: [],
  unsubscribe: null,
});

const lunch = original("m1" as MessageId, "<a@example.com>", ["<r@example.com>"]);
const lunchHeaders = { messageIdHeader: "<a@example.com>", references: ["<r@example.com>"] };
const jane = { id: "acc-1" as AccountId, email: "jane@example.com", signature: "" };

const clickSend = () =>
  act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "Send")
      ?.click(),
  );

const sentDraft = () => (sent[0] as { readonly payload: { readonly draft: object } }).payload.draft;

function ReplyHarness(props: { readonly mode: ReplyMode }) {
  const actions = useMessageActions();
  return (
    <>
      <button type="button" onClick={() => void actions.reply(props.mode)}>
        Open
      </button>
      <ComposeDialog />
    </>
  );
}

describe("reply headers", () => {
  const replyWith = async (mode: ReplyMode) => {
    const registry = AtomRegistry.make({
      initialValues: [
        [composeAtom, null],
        [selectedMessageIdAtom, lunch.summary.id],
        [messageDetailAtom(lunch.summary.id), AsyncResult.success(lunch)],
      ],
      scheduleTask,
    });
    act(() =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <ReplyHarness mode={mode} />
        </RegistryContext.Provider>,
      ),
    );
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent === "Open")
        ?.click(),
    );
    await clickSend();
  };

  it("sends the original's headers with Reply", async () => {
    await replyWith("reply");
    expect(sentDraft()).toMatchObject({
      replyToMessageId: "m1",
      replyHeaders: lunchHeaders,
    });
  });

  it("sends the original's headers with Reply all", async () => {
    await replyWith("replyAll");
    expect(sentDraft()).toMatchObject({
      cc: [{ name: "Carol", address: "carol@example.com" }],
      replyToMessageId: "m1",
      replyHeaders: lunchHeaders,
    });
  });

  it("sends no reply headers with Forward", async () => {
    await replyWith("forward");
    typeInto(
      document.querySelector<HTMLInputElement>('input[placeholder="name@example.com, …"]')!,
      "carol@example.com",
    );
    await clickSend();
    expect(sentDraft()).toMatchObject({ replyToMessageId: null });
    expect(sentDraft()).not.toHaveProperty("replyHeaders");
  });

  it("sends the headers composeFor fills for a suggested reply", async () => {
    act(() =>
      root.render(
        <ComposeForm
          initial={composeFor(lunch, jane, "reply", "Friday works.")}
          onClose={vi.fn()}
        />,
      ),
    );
    await clickSend();
    expect(sentDraft()).toMatchObject({ replyToMessageId: "m1", replyHeaders: lunchHeaders });
  });

  it("sends the headers of the message Focus & Reply targets now", async () => {
    const newer = original("m2" as MessageId, "<b@example.com>", [
      "<r@example.com>",
      "<a@example.com>",
    ]);
    act(() =>
      root.render(
        <ComposeForm
          initial={composeFor(lunch, jane, "reply", null)}
          replyTo={{ messageId: newer.summary.id, headers: replyHeadersOf(newer) }}
          onClose={vi.fn()}
        />,
      ),
    );
    await clickSend();
    expect(sentDraft()).toMatchObject({
      replyToMessageId: "m2",
      replyHeaders: {
        messageIdHeader: "<b@example.com>",
        references: ["<r@example.com>", "<a@example.com>"],
      },
    });
  });
});

function Watch() {
  useConnectionWatch();
  return null;
}

const typeInto = (element: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(() => {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });

const composeSheet = () => document.querySelector<HTMLElement>('[data-sheet="compose"]');

const messageBody = () =>
  document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!;

const buttonWith = (text: string) =>
  [...document.querySelectorAll("button")].find((button) => button.textContent === text);

const sendControl = () => buttonWith("Send") ?? buttonWith("Offline");

describe("compose on a phone", () => {
  let registry: AtomRegistry.AtomRegistry;

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    resetViewport();
  });

  const open = (viewport: Viewport = viewports.phonePortrait) => {
    setViewport(viewport);
    registry = AtomRegistry.make({ scheduleTask });
    registry.set(connectionStateAtom, "connected");
    act(() =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <Watch />
          <ComposeDialog />
        </RegistryContext.Provider>,
      ),
    );
  };

  const connection = (state: ConnectionState) =>
    act(() => registry.set(connectionStateAtom, state));

  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  const send = async () => {
    await act(async () => {
      sendControl()?.click();
      await vi.advanceTimersByTimeAsync(0);
    });
  };

  it("fills the screen with Cancel, the title and Send in its header", () => {
    open();
    const sheet = composeSheet()!;
    expect(sheet).not.toBeNull();
    for (const name of ["fixed", "inset-x-0", "pt-safe", "px-safe", "pb-safe"])
      expect(sheet.className).toContain(name);
    const header = sheet.querySelector("header")!;
    expect([...header.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Cancel",
      "Send",
    ]);
    expect(header.textContent).toContain("New message");
    expect(document.querySelector('[aria-label="Close"]')).toBeNull();
    expect(buttonWith("Discard")).toBeUndefined();
    expect(messageBody().className).toContain("flex-1");
    expect(sheet.querySelector(".overflow-y-auto")?.contains(messageBody())).toBe(true);
  });

  it("follows the visual viewport when the keyboard opens and the page pans", () => {
    open();
    const sheet = composeSheet()!;
    expect(sheet.style.top).toBe("0px");
    expect(sheet.style.height).toBe("844px");
    const viewport = window.visualViewport!;
    act(() => {
      Object.assign(viewport, { height: 508 });
      viewport.dispatchEvent(new Event("resize"));
    });
    expect(sheet.style.height).toBe("508px");
    act(() => {
      Object.assign(viewport, { offsetTop: 120 });
      viewport.dispatchEvent(new Event("scroll"));
    });
    expect(sheet.style.top).toBe("120px");
    expect(sheet.style.height).toBe("508px");
  });

  it("uses 16px fields and the e-mail keyboard on the address fields", () => {
    open();
    act(() => buttonWith("Cc/Bcc")?.click());
    const inputs = [...composeSheet()!.querySelectorAll("input")];
    const [to, cc, bcc, subject] = inputs;
    for (const address of [to!, cc!, bcc!]) {
      expect(address.getAttribute("inputmode")).toBe("email");
      expect(address.getAttribute("autocapitalize")).toBe("off");
      expect(address.getAttribute("autocorrect")).toBe("off");
      expect(address.getAttribute("spellcheck")).toBe("false");
      expect(address.type).toBe("text");
    }
    expect(subject!.getAttribute("inputmode")).toBeNull();
    for (const control of [...inputs, ...composeSheet()!.querySelectorAll("select"), messageBody()])
      expect(control.className).toContain("compact:text-base");
  });

  it("sends to several addresses typed in To", async () => {
    open();
    typeInto(field("bob@example.com"), "bob@example.com, carol@example.com");
    await send();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      payload: {
        draft: {
          to: [
            { name: "", address: "bob@example.com" },
            { name: "", address: "carol@example.com" },
          ],
        },
      },
    });
  });

  it("disables Send with Offline while the host cannot be reached and keeps the text", async () => {
    open();
    typeInto(messageBody(), "Friday works. See you at noon.");
    connection("disconnected");
    wait(1_000);
    expect(sendControl()?.textContent).toBe("Send");
    wait(9_000);
    expect(sendControl()?.textContent).toBe("Offline");
    expect(sendControl()?.disabled).toBe(true);
    await send();
    expect(sent).toEqual([]);
    expect(composeSheet()).not.toBeNull();
    expect(messageBody().value).toBe("Friday works. See you at noon.");
    connection("connected");
    expect(sendControl()?.textContent).toBe("Send");
    expect(sendControl()?.disabled).toBe(false);
    await send();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      payload: { draft: { text: "Friday works. See you at noon." } },
    });
  });

  it("keeps the reply open with its text when the socket reconnects", async () => {
    open();
    typeInto(messageBody(), "Friday works for me.");
    connection("disconnected");
    wait(400);
    connection("connected");
    wait(10_000);
    expect(composeSheet()).not.toBeNull();
    expect(messageBody().value).toBe("Friday works for me.");
    expect(sendControl()?.textContent).toBe("Send");
    await send();
    expect(sent).toHaveLength(1);
  });

  it("closes an untouched draft on Cancel and asks before discarding a changed one", () => {
    open();
    typeInto(messageBody(), "Friday works for me.");
    act(() => buttonWith("Cancel")?.click());
    expect(document.body.textContent).toContain("Discard this message?");
    expect(composeSheet()).not.toBeNull();
    act(() => buttonWith("Discard message")?.click());
    expect(composeSheet()).toBeNull();
  });

  it("keeps the draft when an iPad turns to landscape while writing", () => {
    open(viewports.padPortrait);
    typeInto(messageBody(), "Friday works for me.");
    act(() => setViewport(viewports.padLandscape));
    expect(composeSheet()).toBeNull();
    expect(messageBody().value).toBe("Friday works for me.");
    act(() => setViewport(viewports.padPortrait));
    expect(composeSheet()).not.toBeNull();
    expect(messageBody().value).toBe("Friday works for me.");
  });

  it("opens the centered dialog as before in a 1280px desktop window", () => {
    open(viewports.desktop);
    expect(composeSheet()).toBeNull();
    expect(document.querySelector('[aria-label="Close"]')).not.toBeNull();
    expect(field("bob@example.com").getAttribute("inputmode")).toBeNull();
    expect(field("bob@example.com").getAttribute("spellcheck")).toBeNull();
    expect(messageBody().className).toContain("min-h-64");
    const labels = [...document.querySelectorAll("button")].map((button) => button.textContent);
    expect(labels.slice(-2)).toEqual(["Discard", "Send"]);
    connection("disconnected");
    wait(15_000);
    expect(sendControl()?.textContent).toBe("Send");
    expect(sendControl()?.disabled).toBe(false);
  });
});

describe("switchAccount", () => {
  const first = "acc-1" as AccountId;
  const second = "acc-2" as AccountId;
  const accounts = [
    { id: first, signature: "Jane Doe" },
    { id: second, signature: "J. Doe" },
  ];
  const draft = {
    accountId: first,
    to: "",
    cc: "",
    bcc: "",
    subject: "",
    text: "Hello\n\n-- \nJane Doe",
    replyToMessageId: null,
  };

  it("replaces an untouched signature and keeps an edited one", () => {
    expect(switchAccount(draft, second, accounts)).toEqual({
      ...draft,
      accountId: second,
      text: "Hello\n\n-- \nJ. Doe",
    });
    const edited = { ...draft, text: "Hello\n\n-- \nJane" };
    expect(switchAccount(edited, second, accounts)).toEqual({ ...edited, accountId: second });
  });
});
