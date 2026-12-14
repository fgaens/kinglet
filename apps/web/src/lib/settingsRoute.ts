import { useSyncExternalStore } from "react";

export const settingsSections = [
  "accounts",
  "screener",
  "destinations",
  "notifications",
  "assistant",
  "access",
  "about",
] as const;
export type SettingsSection = (typeof settingsSections)[number];

const prefix = "#/settings";

const isSection = (value: string): value is SettingsSection =>
  (settingsSections as ReadonlyArray<string>).includes(value);

export const parseSettingsHash = (hash: string): SettingsSection | null => {
  if (hash !== prefix && !hash.startsWith(`${prefix}/`)) return null;
  const section = hash.slice(prefix.length + 1).split("/")[0] ?? "";
  return isSection(section) ? section : settingsSections[0];
};

export const settingsHash = (section: SettingsSection = settingsSections[0]) =>
  `${prefix}/${section}`;

export const openSettings = (section?: SettingsSection) => {
  const target = settingsHash(section);
  if (window.location.hash !== target) window.location.hash = target;
};

export const closeSettings = () => {
  if (parseSettingsHash(window.location.hash) === null) return;
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
  window.dispatchEvent(new HashChangeEvent("hashchange"));
};

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

const currentSection = () => parseSettingsHash(window.location.hash);

export const useSettingsSection = () => useSyncExternalStore(subscribe, currentSection, () => null);
