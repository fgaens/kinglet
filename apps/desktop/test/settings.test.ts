import { describe, expect, it, vi } from "vitest";
import { openSettingsScript, showSettings, type SettingsTarget } from "../src/settings.ts";

const target = (loading: boolean) => {
  const listeners: Array<() => void> = [];
  const executeJavaScript = vi.fn(() => Promise.resolve(undefined));
  const contents = {
    isLoading: () => loading,
    once: (_event: string, listener: () => void) => {
      listeners.push(listener);
      return contents;
    },
    executeJavaScript,
  } as unknown as SettingsTarget;
  return { contents, listeners, executeJavaScript };
};

describe("showSettings", () => {
  it("sets the settings hash in a loaded window", () => {
    const { contents, executeJavaScript } = target(false);
    showSettings(contents);
    expect(executeJavaScript).toHaveBeenCalledWith('window.location.hash = "#/settings";');
  });

  it("waits for a loading window to finish", () => {
    const { contents, listeners, executeJavaScript } = target(true);
    showSettings(contents);
    expect(executeJavaScript).not.toHaveBeenCalled();
    listeners.forEach((listener) => listener());
    expect(executeJavaScript).toHaveBeenCalledWith(openSettingsScript);
  });
});
