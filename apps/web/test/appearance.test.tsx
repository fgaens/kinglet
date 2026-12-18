import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceForm } from "../src/components/settings/AppearanceSection.tsx";
import {
  APPEARANCE_KEY,
  applyAppearance,
  defaultAppearance,
  parseAppearance,
  resolveDark,
  serializeAppearance,
} from "../src/lib/appearance.ts";
import { parseSettingsHash } from "../src/lib/settingsRoute.ts";
import { themes, type Palette } from "../src/lib/themes.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("stored appearance", () => {
  it("falls back to the system mode and the Kinglet theme", () => {
    expect(parseAppearance(null)).toEqual(defaultAppearance);
    expect(parseAppearance("{nope")).toEqual(defaultAppearance);
    expect(parseAppearance("42")).toEqual(defaultAppearance);
    expect(parseAppearance('{"mode":"dim","theme":"vaporwave"}')).toEqual(defaultAppearance);
    expect(defaultAppearance).toEqual({ mode: "system", theme: "kinglet" });
  });

  it("reads a stored mode and theme", () => {
    expect(parseAppearance('{"mode":"dark","theme":"dracula"}')).toEqual({
      mode: "dark",
      theme: "dracula",
    });
  });

  it("stores both variants so the page can paint them before the app loads", () => {
    const stored = JSON.parse(serializeAppearance({ mode: "light", theme: "nord" }));
    expect(stored).toMatchObject({ mode: "light", theme: "nord" });
    expect(stored.light["--background"]).toBe("#eceff4");
    expect(stored.dark["--background"]).toBe("#2e3440");
    expect(parseAppearance(serializeAppearance({ mode: "light", theme: "nord" }))).toEqual({
      mode: "light",
      theme: "nord",
    });
  });

  it("uses a key of its own", () => {
    expect(APPEARANCE_KEY).toBe("kinglet.appearance");
  });
});

describe("resolveDark", () => {
  it("follows the system only in system mode", () => {
    expect(resolveDark("system", true)).toBe(true);
    expect(resolveDark("system", false)).toBe(false);
    expect(resolveDark("light", true)).toBe(false);
    expect(resolveDark("dark", false)).toBe(true);
  });
});

describe("applyAppearance", () => {
  it("sets the dark class, color scheme and the theme's colors", () => {
    const root = document.createElement("div");
    applyAppearance({ mode: "system", theme: "github" }, true, root);
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.dataset.theme).toBe("github");
    expect(root.style.colorScheme).toBe("dark");
    expect(root.style.getPropertyValue("--background")).toBe("#0d1117");
    expect(root.style.getPropertyValue("--accent")).toBe("#4493f8");

    applyAppearance({ mode: "light", theme: "github" }, true, root);
    expect(root.classList.contains("dark")).toBe(false);
    expect(root.style.colorScheme).toBe("light");
    expect(root.style.getPropertyValue("--background")).toBe("#ffffff");
  });
});

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const luminance = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
};

const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

describe("themes", () => {
  const hexThemes = themes.filter((theme) => theme.id !== "kinglet");
  const variants = hexThemes.flatMap((theme) =>
    (["light", "dark"] as const).map(
      (variant) => [`${theme.id} ${variant}`, theme[variant] as Palette] as const,
    ),
  );

  it("have unique ids", () => {
    expect(new Set(themes.map((theme) => theme.id)).size).toBe(themes.length);
  });

  it.each(variants)("%s keeps text readable", (_, palette) => {
    expect(contrast(palette.foreground, palette.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.foreground, palette.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.foreground, palette.accentSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette.muted, palette.background)).toBeGreaterThanOrEqual(3);
    expect(contrast(palette.accentForeground, palette.accent)).toBeGreaterThanOrEqual(3);
  });
});

describe("Appearance settings", () => {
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

  it("has its own settings link", () => {
    expect(parseSettingsHash("#/settings/appearance")).toBe("appearance");
  });

  it("shows the modes and every theme with the current one checked", () => {
    act(() =>
      root.render(
        <AppearanceForm
          appearance={{ mode: "dark", theme: "ocean" }}
          dark={true}
          onChange={vi.fn()}
        />,
      ),
    );
    const checked = Array.from(container.querySelectorAll<HTMLInputElement>("input:checked"));
    expect(checked.map((input) => input.value)).toEqual(["dark", "ocean"]);
    const names = Array.from(container.querySelectorAll('input[name="appearance-theme"]')).map(
      (input) => (input as HTMLInputElement).value,
    );
    expect(names).toEqual(themes.map((theme) => theme.id));
    expect(container.textContent).toContain("Popular editor themes");
  });

  it("reports a picked mode and theme", () => {
    const onChange = vi.fn();
    act(() =>
      root.render(
        <AppearanceForm appearance={defaultAppearance} dark={false} onChange={onChange} />,
      ),
    );
    act(() => container.querySelector<HTMLInputElement>('input[value="light"]')?.click());
    act(() => container.querySelector<HTMLInputElement>('input[value="tokyo-night"]')?.click());
    expect(onChange.mock.calls).toEqual([[{ mode: "light" }], [{ theme: "tokyo-night" }]]);
  });
});
