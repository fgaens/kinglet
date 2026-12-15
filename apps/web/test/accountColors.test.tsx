import type { AccountColor, AccountId } from "@kinglet/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountColorPicker } from "../src/components/settings/AccountColorPicker.tsx";
import { accountColors, visibleAccountColors } from "../src/lib/accountColors.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const accounts = (...colors: ReadonlyArray<AccountColor | null>) =>
  colors.map((color, index) => ({ id: `acc-${index + 1}` as AccountId, color }));
const assigned = (...colors: ReadonlyArray<AccountColor | null>) => [
  ...accountColors(accounts(...colors)).values(),
];

describe("account colors", () => {
  it("gives accounts without a choice a color by position", () => {
    expect(assigned(null, null, null)).toEqual(["fuchsia", "sky", "emerald"]);
  });

  it("keeps the chosen color and moves an automatic one out of its way", () => {
    expect(assigned("sky", null, null)).toEqual(["sky", "fuchsia", "emerald"]);
    expect(assigned(null, "amber", null)).toEqual(["fuchsia", "amber", "emerald"]);
  });

  it("allows the same choice twice and more accounts than colors", () => {
    expect(assigned("rose", "rose")).toEqual(["rose", "rose"]);
    expect(assigned(...Array.from({ length: 9 }, () => null))).toHaveLength(9);
  });

  it("marks a single account only when its color was chosen", () => {
    expect(visibleAccountColors(accounts(null)).size).toBe(0);
    expect([...visibleAccountColors(accounts("teal")).values()]).toEqual(["teal"]);
    expect(visibleAccountColors(accounts(null, null)).size).toBe(2);
  });
});

describe("AccountColorPicker", () => {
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

  it("shows the current choice and reports a new one", () => {
    const onSelect = vi.fn();
    act(() =>
      root.render(
        <AccountColorPicker
          account={{ email: "jane@example.com", color: "sky" }}
          onSelect={onSelect}
        />,
      ),
    );
    const pressed = [...container.querySelectorAll('button[aria-pressed="true"]')];
    expect(pressed.map((button) => button.getAttribute("aria-label"))).toEqual(["sky"]);
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="rose"]')?.click());
    expect(onSelect).toHaveBeenLastCalledWith("rose");
    act(() => container.querySelector<HTMLButtonElement>("button")?.click());
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });
});
