import { readFileSync } from "node:fs";
import * as NodePath from "node:path";
import { RegistryProvider, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { MessageId } from "@kinglet/contracts";
import type { Atom } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionSheet } from "../src/components/mail/ActionSheet.tsx";
import { SettingsPanel, sectionEntries } from "../src/components/settings/SettingsOverlay.tsx";
import { AppShell } from "../src/components/shell/AppShell.tsx";
import { selectedMessageIdAtom } from "../src/state/mail.ts";
import { fakeActions } from "./support/fakeActions.ts";
import { resetViewport, setViewport, viewports, type Viewport } from "./support/viewport.ts";

vi.mock("../src/components/shell/EnvironmentStatus.tsx", () => ({
  EnvironmentStatus: () => null,
}));
vi.mock("../src/components/shell/NotificationToggle.tsx", () => ({
  NotificationToggle: () => null,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const m1 = "m1" as MessageId;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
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

function Shell(props: { readonly assistantOpen: boolean }) {
  const selected = useAtomValue(selectedMessageIdAtom);
  const setSelected = useAtomSet(selectedMessageIdAtom);
  return (
    <AppShell
      sidebar={(navigate) => (
        <button type="button" onClick={() => navigate("list")}>
          Archive folder
        </button>
      )}
      list={(navigate) => (
        <button
          type="button"
          onClick={() => {
            setSelected(m1);
            navigate("reader");
          }}
        >
          Lunch on Friday?
        </button>
      )}
      reader={() => <p>Reading {selected ?? "nothing"}</p>}
      assistant={() => <p>Assistant</p>}
      assistantOpen={props.assistantOpen}
    />
  );
}

const show = (
  viewport: Viewport,
  options: { readonly selected?: MessageId; readonly assistantOpen?: boolean } = {},
) => {
  setViewport(viewport);
  const values: ReadonlyArray<readonly [Atom.Atom<unknown>, unknown]> =
    options.selected === undefined ? [] : [[selectedMessageIdAtom, options.selected]];
  act(() =>
    root.render(
      <RegistryProvider initialValues={values}>
        <Shell assistantOpen={options.assistantOpen ?? false} />
      </RegistryProvider>,
    ),
  );
};

const pane = (name: string) => container.querySelector<HTMLElement>(`[data-pane="${name}"]`);
const compactShell = () => container.querySelector('[data-layout="compact"]');
const shown = (name: string) => {
  const element = pane(name);
  return element !== null && !element.className.includes("invisible");
};

const compactViewports: ReadonlyArray<readonly [string, Viewport]> = [
  ["iPhone portrait 390×844", viewports.phonePortrait],
  ["iPhone landscape 844×390", viewports.phoneLandscape],
  ["iPad portrait 820×1180", viewports.padPortrait],
  ["iPad Split View 590×820", viewports.padSplit],
  ["desktop browser 560×800", viewports.desktopTiny],
];

const wideViewports: ReadonlyArray<readonly [string, Viewport]> = [
  ["iPad landscape 1180×820", viewports.padLandscape],
  ["desktop browser 900×700", viewports.desktopNarrow],
  ["desktop 1280×800", viewports.desktop],
];

describe("compact layout", () => {
  it.each(compactViewports)("shows one screen at %s", (_name, viewport) => {
    show(viewport);
    expect(compactShell()).not.toBeNull();
    expect(shown("list")).toBe(true);
    expect(pane("sidebar")).toBeNull();
    expect(pane("reader")).toBeNull();
    expect(pane("assistant")).toBeNull();
  });

  it.each(wideViewports)("keeps the panes at %s", (_name, viewport) => {
    show(viewport);
    expect(compactShell()).toBeNull();
    expect(pane("sidebar")).not.toBeNull();
    expect(pane("list")).not.toBeNull();
    expect(pane("reader")).not.toBeNull();
    expect(pane("assistant")).not.toBeNull();
  });

  it("covers the list with the message and keeps it mounted, hidden and inert", () => {
    show(viewports.phonePortrait);
    const list = pane("list")!;
    act(() => list.querySelector("button")!.click());
    expect(pane("list")).toBe(list);
    expect(list.className).toContain("invisible");
    expect(list.hasAttribute("inert")).toBe(true);
    expect(shown("reader")).toBe(true);
    expect(pane("reader")?.textContent).toBe("Reading m1");
  });

  it("shows the same message alone after moving into Split View, and the panes again after", () => {
    show(viewports.padLandscape, { selected: m1 });
    expect(pane("reader")?.textContent).toBe("Reading m1");
    act(() => setViewport(viewports.padSplit));
    expect(compactShell()).not.toBeNull();
    expect(pane("reader")?.textContent).toBe("Reading m1");
    expect(pane("list")?.hasAttribute("inert")).toBe(true);
    expect(window.location.hash).toBe("#/message/m1");
    act(() => setViewport(viewports.padLandscape));
    expect(compactShell()).toBeNull();
    expect(pane("reader")?.textContent).toBe("Reading m1");
  });
});

const todayClasses = {
  shell: "flex h-full overflow-hidden bg-background text-foreground",
  sidebar:
    "hidden md:flex relative w-full flex-col border-border bg-surface md:w-(--sidebar-width) md:border-r",
  list: "flex relative w-full flex-col border-border md:w-(--list-width) md:border-r",
  reader: "hidden md:flex flex-1 flex-col",
  assistant:
    "hidden relative w-full flex-col border-border md:flex-1 md:border-l xl:w-(--assistant-width) xl:flex-initial",
};

const todayWithAssistant = {
  ...todayClasses,
  reader: "hidden xl:flex flex-1 flex-col",
  assistant:
    "hidden md:flex relative w-full flex-col border-border md:flex-1 md:border-l xl:w-(--assistant-width) xl:flex-initial",
};

describe("wide windows with a mouse", () => {
  it.each([
    ["900×700", viewports.desktopNarrow],
    ["1280×800", viewports.desktop],
  ])("render exactly today's panes and classes at %s", (_name, viewport) => {
    show(viewport, { selected: m1 });
    const shell = container.firstElementChild as HTMLElement;
    expect(shell.className).toBe(todayClasses.shell);
    expect(shell.style.getPropertyValue("--sidebar-width")).toBe("240px");
    expect([...shell.children].map((child) => child.getAttribute("data-pane"))).toEqual([
      "sidebar",
      "list",
      "reader",
      "assistant",
    ]);
    for (const name of ["sidebar", "list", "reader", "assistant"] as const)
      expect(pane(name)?.className).toBe(todayClasses[name]);
    expect(pane("sidebar")?.textContent).toContain("Kinglet");
    expect(container.querySelectorAll('[role="separator"]').length).toBe(3);
    expect(window.location.hash).toBe("");
  });

  it.each([
    ["900×700", viewports.desktopNarrow],
    ["1280×800", viewports.desktop],
  ])("render today's classes with the assistant open at %s", (_name, viewport) => {
    show(viewport, { assistantOpen: true });
    for (const name of ["sidebar", "list", "reader", "assistant"] as const)
      expect(pane(name)?.className).toBe(todayWithAssistant[name]);
  });

  it("writes no route when a message opens", () => {
    show(viewports.desktop);
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    act(() => pane("list")!.querySelector("button")!.click());
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
    push.mockRestore();
    replace.mockRestore();
  });
});

describe("phone viewport", () => {
  it("covers the screen without turning off pinch zoom", () => {
    const html = readFileSync(NodePath.join(import.meta.dirname, "..", "index.html"), "utf8");
    expect(html).toContain("viewport-fit=cover");
    expect(html).not.toContain("maximum-scale");
    expect(html).not.toContain("user-scalable");
  });

  it("sizes, stops the bounce and drops the tap highlight in compact only", () => {
    const css = readFileSync(NodePath.join(import.meta.dirname, "..", "src", "styles.css"), "utf8");
    const query = "@media (max-width: 599px), (max-width: 1023px) and (pointer: coarse) {";
    const compact = css.slice(css.lastIndexOf(query));
    expect(compact).toContain("height: 100dvh;");
    expect(compact).toContain("overscroll-behavior: none;");
    expect(compact).toContain("overscroll-behavior: contain;");
    expect(compact).toContain("-webkit-tap-highlight-color: transparent;");
    expect(css.slice(0, css.lastIndexOf(query))).not.toContain("100dvh");
  });

  it("pads the compact screens and the bottom edge with the safe areas", () => {
    show(viewports.phoneLandscape);
    const list = pane("list")!;
    for (const name of ["pt-safe", "px-safe", "pb-safe"]) expect(list.className).toContain(name);
    act(() => list.querySelector("button")!.click());
    const reader = pane("reader")!;
    expect(reader.className).toContain("pt-safe");
    expect(reader.className).toContain("px-safe");
    expect(reader.className).not.toContain("pb-safe");
  });

  it("pads Mailboxes and the assistant", () => {
    window.history.replaceState(null, "", "/#/mailboxes");
    show(viewports.phonePortrait, { assistantOpen: true });
    expect(pane("sidebar")?.className).toContain("pt-safe");
    expect(pane("sidebar")?.className).toContain("pb-safe");
    window.history.replaceState(null, "", "/#/assistant");
    act(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
    expect(pane("assistant")?.className).toContain("pt-safe");
    expect(pane("assistant")?.className).toContain("pb-safe");
  });

  it("puts no safe-area classes on the wide shell", () => {
    show(viewports.desktop, { selected: m1 });
    expect(container.innerHTML).not.toContain("-safe");
  });

  const sections = {
    ...sectionEntries,
    about: { ...sectionEntries.about, component: () => null },
  };

  const settingsPopup = () => document.querySelector<HTMLElement>('[role="dialog"]');

  it("pads Settings and the action sheet in compact", () => {
    setViewport(viewports.phoneLandscape);
    act(() =>
      root.render(
        <RegistryProvider>
          <SettingsPanel section="about" sections={sections} onSelect={vi.fn()} onClose={vi.fn()} />
          <ActionSheet
            open
            onOpenChange={vi.fn()}
            actions={fakeActions()}
            inSearch={false}
            now={new Date()}
            onOpenMessage={undefined}
            onDeletePermanently={vi.fn()}
          />
        </RegistryProvider>,
      ),
    );
    const settings = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
      (dialog) => dialog.textContent?.includes("Settings") === true,
    )!;
    for (const name of ["pt-safe", "px-safe", "pb-safe"])
      expect(settings.className).toContain(name);
    const sheet = document.querySelector<HTMLElement>('[data-sheet="actions"]')!;
    expect(sheet.className).toContain("pb-safe");
    expect(sheet.className).toContain("px-safe");
  });

  it("keeps Settings without safe-area classes in a wide window", () => {
    setViewport(viewports.desktop);
    act(() =>
      root.render(
        <SettingsPanel section="about" sections={sections} onSelect={vi.fn()} onClose={vi.fn()} />,
      ),
    );
    expect(settingsPopup()?.className).not.toContain("-safe");
  });
});
