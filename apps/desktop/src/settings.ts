import type { WebContents } from "electron";

export const settingsHash = "#/settings";

export const openSettingsScript = `window.location.hash = ${JSON.stringify(settingsHash)};`;

export type SettingsTarget = Pick<WebContents, "isLoading" | "once" | "executeJavaScript">;

export const showSettings = (contents: SettingsTarget) => {
  const run = () => void contents.executeJavaScript(openSettingsScript).catch(() => undefined);
  if (contents.isLoading()) contents.once("did-finish-load", run);
  else run();
};
