import { RegistryContext, scheduleTask, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { MailboxId, MessageId, MessageListScope, MessageLocation } from "@kinglet/contracts";
import { AtomRegistry, type Atom } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/components/shell/AppShell.tsx";
import { Notice } from "../src/components/shell/Notice.tsx";
import { useMessageLink } from "../src/hooks/useMessageLink.ts";
import { closeSettings, openSettings, useSettingsSection } from "../src/lib/settingsRoute.ts";
import { noticeAtom, selectedMessageIdAtom, selectedScopeAtom } from "../src/state/mail.ts";
import { resetViewport, setViewport, viewports, type Viewport } from "./support/viewport.ts";

const located = vi.hoisted(() => ({
  answer: null as unknown,
  requests: [] as Array<unknown>,
}));

vi.mock("../src/state/mail.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/state/mail.ts")>();
  const { Effect } = await import("effect");
  const { Atom } = await import("effect/reactivity");
  return {
    ...original,
    locateMessageAtom: Atom.fn((arg: unknown) =>
      Effect.sync(() => {
        located.requests.push(arg);
        return located.answer;
      }),
    ),
  };
});

vi.mock("../src/components/shell/EnvironmentStatus.tsx", () => ({
  EnvironmentStatus: () => null,
}));
vi.mock("../src/components/shell/NotificationToggle.tsx", () => ({
  NotificationToggle: () => null,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const m1 = "m1" as MessageId;
const m2 = "m2" as MessageId;
const archive = "b3" as MailboxId;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  located.answer = null;
  located.requests.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetViewport();
  window.history.replaceState(null, "", "/");
});

function Shell() {
  useMessageLink();
  const selected = useAtomValue(selectedMessageIdAtom);
  const setSelected = useAtomSet(selectedMessageIdAtom);
  const section = useSettingsSection();
  return (
    <>
      <AppShell
        sidebar={(navigate) => (
          <button type="button" onClick={() => navigate("list")}>
            Archive folder
          </button>
        )}
        list={(navigate) => (
          <div data-testid="scroller" className="overflow-y-auto">
            <button type="button" onClick={() => navigate("sidebar")}>
              Mailboxes
            </button>
            {[m1, m2].map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setSelected(id);
                  navigate("reader");
                }}
              >
                Open {id}
              </button>
            ))}
          </div>
        )}
        reader={(navigate) => (
          <>
            <button type="button" onClick={() => navigate("list")}>
              Back
            </button>
            <p data-testid="reading">{selected ?? "nothing"}</p>
          </>
        )}
        assistant={() => null}
        assistantOpen={false}
      />
      {section === null ? null : <p data-testid="settings">Settings {section}</p>}
      <Notice />
    </>
  );
}

const show = (
  viewport: Viewport,
  values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> = [],
) => {
  setViewport(viewport);
  const registry = AtomRegistry.make({ initialValues: values, scheduleTask });
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <Shell />
      </RegistryContext.Provider>,
    ),
  );
  return registry;
};

const screen = () => {
  if (container.querySelector('[data-testid="settings"]') !== null) return "settings";
  for (const name of ["reader", "sidebar", "assistant"])
    if (container.querySelector(`[data-pane="${name}"]`) !== null) return name;
  return "list";
};

const click = (text: string) =>
  act(() =>
    [...container.querySelectorAll("button")]
      .find((button) => button.textContent === text)!
      .click(),
  );

const popped = async (run: () => void) => {
  const done = new Promise((resolve) =>
    window.addEventListener("popstate", resolve, { once: true }),
  );
  await act(async () => {
    run();
    await done;
  });
};

const depth = () => (window.history.state as { kinglet?: number } | null)?.kinglet ?? 0;

describe("Back in the compact layout", () => {
  it("returns from a message to the list at the same scroll position", async () => {
    show(viewports.phonePortrait);
    const scroller = container.querySelector<HTMLElement>('[data-testid="scroller"]')!;
    scroller.scrollTop = 480;
    click(`Open ${m1}`);
    expect(screen()).toBe("reader");
    expect(window.location.hash).toBe("#/message/m1");
    expect(depth()).toBe(1);
    await popped(() => click("Back"));
    expect(screen()).toBe("list");
    expect(window.location.hash).toBe("");
    expect(container.querySelector('[data-testid="scroller"]')).toBe(scroller);
    expect(scroller.scrollTop).toBe(480);
  });

  it("follows the browser's Back and Safari's edge swipe", async () => {
    const registry = show(viewports.phonePortrait);
    click(`Open ${m1}`);
    expect(depth()).toBe(1);
    await popped(() => window.history.back());
    expect(screen()).toBe("list");
    expect(registry.get(selectedMessageIdAtom)).toBeNull();
    await popped(() => window.history.forward());
    expect(screen()).toBe("reader");
    expect(registry.get(selectedMessageIdAtom)).toBe(m1);
  });

  it("goes Mailboxes → list on Back and does not add an entry for a folder choice", async () => {
    show(viewports.phonePortrait);
    const push = vi.spyOn(window.history, "pushState");
    click("Mailboxes");
    expect(screen()).toBe("sidebar");
    expect(window.location.hash).toBe("#/mailboxes");
    await popped(() => click("Archive folder"));
    expect(screen()).toBe("list");
    expect(push).toHaveBeenCalledOnce();
    push.mockRestore();
    expect(depth()).toBe(0);
  });

  it("closes Settings to Mailboxes after a section switch, then Back shows the list", async () => {
    show(viewports.phonePortrait);
    click("Mailboxes");
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    act(() => openSettings());
    expect(screen()).toBe("settings");
    expect(depth()).toBe(2);
    act(() => openSettings("appearance"));
    expect(window.location.hash).toBe("#/settings/appearance");
    expect(push).toHaveBeenCalledOnce();
    expect(replace).toHaveBeenCalledOnce();
    expect(depth()).toBe(2);
    push.mockRestore();
    replace.mockRestore();
    await popped(() => act(() => closeSettings()));
    expect(screen()).toBe("sidebar");
    await popped(() => window.history.back());
    expect(screen()).toBe("list");
  });

  it("shows the list instead of leaving Kinglet when no Kinglet entry lies below", () => {
    show(viewports.padLandscape, [[selectedMessageIdAtom, m1]]);
    const length = window.history.length;
    act(() => setViewport(viewports.padSplit));
    expect(screen()).toBe("reader");
    expect(container.querySelector('[data-testid="reading"]')?.textContent).toBe("m1");
    const back = vi.spyOn(window.history, "back");
    click("Back");
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
    expect(screen()).toBe("list");
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/");
    expect(window.history.length).toBe(length);
  });

  it("closes Settings opened by a link to the list", () => {
    window.history.replaceState(null, "", "/#/settings/about");
    show(viewports.phonePortrait);
    expect(screen()).toBe("settings");
    act(() => closeSettings());
    expect(screen()).toBe("list");
    expect(window.location.hash).toBe("");
  });

  it("follows the next message after the shown one is archived", async () => {
    const registry = show(viewports.phonePortrait);
    click(`Open ${m1}`);
    act(() => registry.set(selectedMessageIdAtom, m2));
    expect(window.location.hash).toBe("#/message/m2");
    expect(depth()).toBe(1);
    await popped(() => act(() => registry.set(selectedMessageIdAtom, null)));
    expect(screen()).toBe("list");
  });
});

describe("message links", () => {
  const moved: MessageLocation = {
    _tag: "moved",
    messageId: m2,
    mailboxId: archive,
    mailboxName: "Archive",
    by: "Newsletters",
  };

  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  it("opens a moved message in its folder with the reason", async () => {
    located.answer = moved;
    window.history.replaceState(null, "", `/#/message/${m1}`);
    const registry = show(viewports.phonePortrait);
    await settle();
    expect(located.requests).toEqual([{ payload: { messageId: m1 } }]);
    expect(registry.get(selectedScopeAtom)).toEqual({
      _tag: "mailbox",
      mailboxId: archive,
    } satisfies MessageListScope);
    expect(registry.get(selectedMessageIdAtom)).toBe(m2);
    expect(window.location.hash).toBe("#/message/m2");
    expect(screen()).toBe("reader");
    expect(registry.get(noticeAtom)?.text).toBe("Moved to Archive by Newsletters");
  });

  it("shows the list and says a deleted message is gone", async () => {
    located.answer = { _tag: "gone" } satisfies MessageLocation;
    window.history.replaceState(null, "", `/#/message/${m1}`);
    const registry = show(viewports.phonePortrait);
    await settle();
    expect(screen()).toBe("list");
    expect(window.location.hash).toBe("");
    expect(registry.get(selectedMessageIdAtom)).toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "This message is no longer in Kinglet",
    );
  });

  it("opens the link in a wide window too, without writing a route", async () => {
    located.answer = moved;
    window.history.replaceState(null, "", `/#/message/${m1}`);
    const push = vi.spyOn(window.history, "pushState");
    const registry = show(viewports.desktop);
    await settle();
    expect(registry.get(selectedMessageIdAtom)).toBe(m2);
    expect(registry.get(noticeAtom)?.text).toBe("Moved to Archive by Newsletters");
    expect(window.location.hash).toBe(`#/message/${m1}`);
    expect(push).not.toHaveBeenCalled();
    push.mockRestore();
  });
});

describe("wide windows", () => {
  it("leave history alone while the selection moves", () => {
    const registry = show(viewports.desktop, [[selectedMessageIdAtom, m1]]);
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    for (const id of [m2, m1, m2]) act(() => registry.set(selectedMessageIdAtom, id));
    click(`Open ${m1}`);
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
    push.mockRestore();
    replace.mockRestore();
  });
});
