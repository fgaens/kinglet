import { useSyncExternalStore } from "react";
import { defaultThemeId, isThemeId, themeById, type Palette, type ThemeId } from "./themes.ts";

export const THEME_MODES = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export interface Appearance {
  readonly mode: ThemeMode;
  readonly theme: ThemeId;
}

export const APPEARANCE_KEY = "kinglet.appearance";

export const defaultAppearance: Appearance = { mode: "system", theme: defaultThemeId };

const isMode = (value: unknown): value is ThemeMode =>
  (THEME_MODES as ReadonlyArray<unknown>).includes(value);

export const parseAppearance = (raw: string | null): Appearance => {
  if (raw === null) return defaultAppearance;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return defaultAppearance;
    const { mode, theme } = value as Record<string, unknown>;
    return {
      mode: isMode(mode) ? mode : defaultAppearance.mode,
      theme: isThemeId(theme) ? theme : defaultAppearance.theme,
    };
  } catch {
    return defaultAppearance;
  }
};

const cssNames: Record<keyof Palette, string> = {
  background: "--background",
  surface: "--surface",
  surfaceRaised: "--surface-raised",
  foreground: "--foreground",
  muted: "--muted",
  border: "--border",
  accent: "--accent",
  accentForeground: "--accent-foreground",
  accentSoft: "--accent-soft",
};

export const paletteVariables = (palette: Palette): Record<string, string> =>
  Object.fromEntries(
    (Object.keys(cssNames) as Array<keyof Palette>).map((key) => [cssNames[key], palette[key]]),
  );

export const resolveDark = (mode: ThemeMode, systemDark: boolean) =>
  mode === "dark" || (mode === "system" && systemDark);

export const applyAppearance = (
  appearance: Appearance,
  systemDark: boolean,
  root: HTMLElement = document.documentElement,
) => {
  const dark = resolveDark(appearance.mode, systemDark);
  const theme = themeById(appearance.theme);
  root.classList.toggle("dark", dark);
  root.dataset.theme = theme.id;
  root.style.colorScheme = dark ? "dark" : "light";
  for (const [name, value] of Object.entries(paletteVariables(dark ? theme.dark : theme.light))) {
    root.style.setProperty(name, value);
  }
  for (const tag of root.ownerDocument.querySelectorAll('meta[name="theme-color"]')) {
    const darkTag =
      appearance.mode === "dark" ||
      (appearance.mode === "system" && (tag.getAttribute("media") ?? "").includes("dark"));
    tag.setAttribute("content", (darkTag ? theme.dark : theme.light).background);
  }
};

export const serializeAppearance = (appearance: Appearance) => {
  const theme = themeById(appearance.theme);
  return JSON.stringify({
    mode: appearance.mode,
    theme: theme.id,
    light: paletteVariables(theme.light),
    dark: paletteVariables(theme.dark),
  });
};

const systemQuery = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

const readStored = () => {
  try {
    return window.localStorage.getItem(APPEARANCE_KEY);
  } catch {
    return null;
  }
};

let current: Appearance = defaultAppearance;
let systemDark = false;
const listeners = new Set<() => void>();

const refresh = () => {
  applyAppearance(current, systemDark);
  for (const listener of listeners) listener();
};

export const startAppearance = () => {
  current = parseAppearance(readStored());
  const query = systemQuery();
  systemDark = query?.matches ?? false;
  query?.addEventListener("change", (event) => {
    systemDark = event.matches;
    refresh();
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== APPEARANCE_KEY) return;
    current = parseAppearance(event.newValue);
    refresh();
  });
  refresh();
};

const store = (appearance: Appearance) => {
  try {
    window.localStorage.setItem(APPEARANCE_KEY, serializeAppearance(appearance));
  } catch {
    return;
  }
};

export const setAppearance = (patch: Partial<Appearance>) => {
  current = { ...current, ...patch };
  store(current);
  refresh();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const snapshot = () => current;
const darkSnapshot = () => resolveDark(current.mode, systemDark);

export const useAppearance = () => useSyncExternalStore(subscribe, snapshot, snapshot);

export const useResolvedDark = () => useSyncExternalStore(subscribe, darkSnapshot, () => false);
