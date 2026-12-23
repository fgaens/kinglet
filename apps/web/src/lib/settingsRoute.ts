import { useSyncExternalStore } from "react";
import { goBack, pushHash, replaceHash } from "./history.ts";
import { isCompact } from "./layout.ts";

export const settingsSections = [
  "notifications",
  "appearance",
  "assistant",
  "automation",
  "senders",
  "accounts",
  "access",
  "environments",
  "about",
] as const;
export type SettingsSection = (typeof settingsSections)[number];

export interface SettingsGroup {
  readonly heading: string;
  readonly headingHidden?: true;
  readonly sections: ReadonlyArray<SettingsSection>;
}

export const settingsGroups: ReadonlyArray<SettingsGroup> = [
  { heading: "Preferences", headingHidden: true, sections: ["notifications", "appearance"] },
  { heading: "Agents", sections: ["assistant", "automation"] },
  { heading: "Mail", sections: ["senders"] },
  { heading: "Connections", sections: ["accounts", "access", "environments"] },
  { heading: "More", headingHidden: true, sections: ["about"] },
];

export const defaultSettingsSection: SettingsSection = "accounts";

const prefix = "#/settings";

const isSection = (value: string): value is SettingsSection =>
  (settingsSections as ReadonlyArray<string>).includes(value);

export const parseSettingsHash = (hash: string): SettingsSection | null => {
  if (hash !== prefix && !hash.startsWith(`${prefix}/`)) return null;
  const section = hash.slice(prefix.length + 1).split("/")[0] ?? "";
  if (section === "screener" || section === "destinations") return "senders";
  return isSection(section) ? section : defaultSettingsSection;
};

export const settingsHash = (section: SettingsSection = defaultSettingsSection) =>
  `${prefix}/${section}`;

export const openSettings = (section?: SettingsSection) => {
  const target = settingsHash(section);
  if (window.location.hash === target) return;
  if (!isCompact()) {
    window.location.hash = target;
    return;
  }
  if (parseSettingsHash(window.location.hash) === null) pushHash(target);
  else replaceHash(target);
};

export const closeSettings = () => {
  if (parseSettingsHash(window.location.hash) === null) return;
  if (isCompact()) {
    goBack();
    return;
  }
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
