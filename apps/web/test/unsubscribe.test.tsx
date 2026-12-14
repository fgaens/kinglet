import type { IsoDateTime, UnsubscribeInfo } from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  UnsubscribeControl,
  unsubscribeConfirmation,
} from "../src/components/mail/UnsubscribeControl.tsx";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

const oneClick: UnsubscribeInfo = {
  method: "oneClick",
  target: "news.example.org",
  requestedAt: null,
};
const mail: UnsubscribeInfo = {
  method: "mail",
  target: "leave@news.example.org",
  requestedAt: null,
};

const action = () => container.querySelector<HTMLButtonElement>("button")!;
const dialogButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (candidate) => candidate.textContent === label,
  );

const deferred = () => {
  let resolve: (value: string | null) => void = () => {};
  const promise = new Promise<string | null>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe("UnsubscribeControl", () => {
  it("sends a one-click request at once and is disabled while it runs", async () => {
    const pending = deferred();
    const onUnsubscribe = vi.fn(() => pending.promise);
    render(
      <UnsubscribeControl info={oneClick} from="jane@example.com" onUnsubscribe={onUnsubscribe} />,
    );
    expect(action().textContent).toBe("Unsubscribe");
    expect(action().title).toBe("Asks news.example.org to stop this mail");
    act(() => action().click());
    expect(onUnsubscribe).toHaveBeenCalledTimes(1);
    expect(action().disabled).toBe(true);
    expect(action().textContent).toBe("Unsubscribing…");
    await act(async () => {
      pending.resolve(null);
      await pending.promise;
    });
    expect(action().disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("shows a failure next to the action", async () => {
    const onUnsubscribe = vi.fn(async () => "The sender's server answered 500");
    render(
      <UnsubscribeControl info={oneClick} from="jane@example.com" onUnsubscribe={onUnsubscribe} />,
    );
    await act(async () => {
      action().click();
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "The sender's server answered 500",
    );
  });

  it("says when the user asked before and keeps the action", () => {
    render(
      <UnsubscribeControl
        info={{ ...oneClick, requestedAt: "2025-03-04T09:00:00.000Z" as IsoDateTime }}
        from="jane@example.com"
        onUnsubscribe={vi.fn()}
      />,
    );
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Unsubscribe requested",
    );
    expect(container.querySelector('[role="status"]')?.textContent).toContain("2025");
    expect(action().textContent).toBe("Unsubscribe again");
  });

  it("asks before sending an unsubscribe email", async () => {
    const onUnsubscribe = vi.fn(async () => null);
    render(
      <UnsubscribeControl info={mail} from="jane@example.com" onUnsubscribe={onUnsubscribe} />,
    );
    act(() => action().click());
    expect(onUnsubscribe).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Send an unsubscribe email?");
    expect(dialog?.textContent).toContain(
      unsubscribeConfirmation("jane@example.com", "leave@news.example.org"),
    );
    act(() => dialogButton("Cancel")?.click());
    expect(onUnsubscribe).not.toHaveBeenCalled();
    act(() => action().click());
    await act(async () => {
      dialogButton("Send")?.click();
      await Promise.resolve();
    });
    expect(onUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it("names both addresses in the confirmation", () => {
    expect(unsubscribeConfirmation("jane@example.com", "leave@news.example.org")).toBe(
      "Kinglet sends an email from jane@example.com to leave@news.example.org asking to stop this mail. A copy is kept in Sent.",
    );
    expect(unsubscribeConfirmation("", "leave@news.example.org")).toContain("from your account");
  });

  it("links to the sender's page when that is the only way", () => {
    render(
      <UnsubscribeControl
        info={{ method: "link", target: "https://news.example.org/u/42", requestedAt: null }}
        from="jane@example.com"
        onUnsubscribe={vi.fn()}
      />,
    );
    const link = container.querySelector("a");
    expect(link?.href).toBe("https://news.example.org/u/42");
    expect(link?.target).toBe("_blank");
    expect(link?.rel).toBe("noreferrer noopener");
    expect(container.querySelector("button")).toBeNull();
  });
});
