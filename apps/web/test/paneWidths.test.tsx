import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaneResizer } from "../src/components/shell/PaneResizer.tsx";
import { usePaneWidths } from "../src/hooks/usePaneWidths.ts";
import {
  clampPaneWidth,
  defaultPaneWidths,
  loadPaneWidths,
  PANE_WIDTHS_KEY,
  parsePaneWidths,
} from "../src/lib/paneWidths.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("pane widths", () => {
  it("keeps a width between the limits of its pane and the available room", () => {
    expect(clampPaneWidth("sidebar", 20)).toBe(180);
    expect(clampPaneWidth("sidebar", 900)).toBe(400);
    expect(clampPaneWidth("list", 600, 500)).toBe(500);
    expect(clampPaneWidth("list", 600, 100)).toBe(280);
  });

  it("falls back to the default width for missing or broken values", () => {
    expect(parsePaneWidths(null)).toEqual(defaultPaneWidths);
    expect(parsePaneWidths("{nope")).toEqual(defaultPaneWidths);
    expect(parsePaneWidths("null")).toEqual(defaultPaneWidths);
    expect(parsePaneWidths('{"sidebar":300,"list":"wide","assistant":5000}')).toEqual({
      sidebar: 300,
      list: 384,
      assistant: 720,
    });
  });
});

const layout: Record<string, number> = { sidebar: 240, list: 384, reader: 488, assistant: 420 };

function Shell(props: { readonly wide?: boolean }) {
  const panes = usePaneWidths();
  return (
    <div ref={panes.shellRef} style={panes.style} data-testid="shell">
      <aside data-pane="sidebar">
        <PaneResizer pane="sidebar" label="Sidebar" edge="right" panes={panes} className="" />
      </aside>
      <section data-pane="list">
        {props.wide === true ? null : (
          <PaneResizer pane="list" label="List" edge="right" panes={panes} className="" />
        )}
      </section>
      {props.wide === true ? null : <main data-pane="reader" />}
      <aside data-pane="assistant">
        <PaneResizer pane="assistant" label="Assistant" edge="left" panes={panes} className="" />
      </aside>
    </div>
  );
}

describe("PaneResizer", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute("role") === "separator"
        ? 8
        : (layout[this.dataset["pane"] ?? ""] ?? 0);
    });
    HTMLElement.prototype.setPointerCapture = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  const handle = (label: string) =>
    container.querySelector<HTMLElement>(`[role="separator"][aria-label="${label}"]`)!;
  const variable = (name: string) =>
    container.querySelector<HTMLElement>('[data-testid="shell"]')?.style.getPropertyValue(name);
  const pointer = (label: string, type: string, clientX: number) =>
    act(() => {
      handle(label).dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }));
    });
  const drag = (label: string, from: number, to: number) => {
    pointer(label, "pointerdown", from);
    pointer(label, "pointermove", to);
  };

  it("follows the pointer and remembers the width on release", () => {
    act(() => root.render(<Shell />));
    drag("Sidebar", 240, 300);
    expect(variable("--sidebar-width")).toBe("300px");
    expect(window.localStorage.getItem(PANE_WIDTHS_KEY)).toBeNull();
    pointer("Sidebar", "pointerup", 300);
    expect(handle("Sidebar").getAttribute("aria-valuenow")).toBe("300");
    expect(loadPaneWidths()).toEqual({ sidebar: 300, list: 384, assistant: 420 });
    pointer("Sidebar", "pointermove", 350);
    expect(variable("--sidebar-width")).toBe("300px");
  });

  it("widens the assistant when its left edge moves left", () => {
    act(() => root.render(<Shell />));
    drag("Assistant", 1000, 900);
    expect(variable("--assistant-width")).toBe("520px");
  });

  it("leaves the reader its minimum width", () => {
    act(() => root.render(<Shell />));
    drag("List", 600, 1100);
    expect(variable("--list-width")).toBe("584px");
  });

  it("leaves the list its minimum width when it fills the window", () => {
    act(() => root.render(<Shell wide />));
    drag("Sidebar", 240, 800);
    expect(variable("--sidebar-width")).toBe("344px");
  });

  it("resizes with the arrow keys and resets on double-click", () => {
    act(() => root.render(<Shell />));
    const press = (key: string) =>
      act(() => {
        handle("List").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    press("ArrowRight");
    expect(loadPaneWidths().list).toBe(400);
    press("j");
    expect(loadPaneWidths().list).toBe(400);
    act(() => {
      handle("List").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(loadPaneWidths().list).toBe(384);
    expect(variable("--list-width")).toBe("384px");
  });

  it("changes nothing on a click without movement", () => {
    act(() => root.render(<Shell />));
    pointer("Sidebar", "pointerdown", 240);
    pointer("Sidebar", "pointerup", 240);
    expect(window.localStorage.getItem(PANE_WIDTHS_KEY)).toBeNull();
  });
});
