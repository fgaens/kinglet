import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountId } from "@kinglet/contracts";
import {
  ComposeDialog,
  ComposeForm,
  switchAccount,
} from "../src/components/mail/ComposeDialog.tsx";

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
  };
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
