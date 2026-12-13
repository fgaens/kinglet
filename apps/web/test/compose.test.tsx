import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposeDialog } from "../src/components/mail/ComposeDialog.tsx";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const sent = vi.hoisted((): Array<unknown> => []);

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const { Effect } = await import("effect");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    ...original,
    accountsAtom: Atom.make(
      AsyncResult.success([{ id: "acc-1", email: "jane@example.com", displayName: "Jane Doe" }]),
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
        return { followUp: null };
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
});
