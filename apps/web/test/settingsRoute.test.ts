import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeSettings,
  openSettings,
  parseSettingsHash,
  settingsHash,
} from "../src/lib/settingsRoute.ts";

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("parseSettingsHash", () => {
  it("reads the section from the hash", () => {
    expect(parseSettingsHash("#/settings/about")).toBe("about");
    expect(parseSettingsHash("#/settings/accounts")).toBe("accounts");
    expect(parseSettingsHash("#/settings/destinations")).toBe("destinations");
    expect(parseSettingsHash("#/settings/notifications")).toBe("notifications");
    expect(parseSettingsHash("#/settings/assistant")).toBe("assistant");
    expect(parseSettingsHash("#/settings/environments")).toBe("environments");
  });

  it("falls back to the first section", () => {
    expect(parseSettingsHash("#/settings")).toBe("accounts");
    expect(parseSettingsHash("#/settings/")).toBe("accounts");
    expect(parseSettingsHash("#/settings/unknown")).toBe("accounts");
  });

  it("ignores other hashes", () => {
    expect(parseSettingsHash("")).toBeNull();
    expect(parseSettingsHash("#")).toBeNull();
    expect(parseSettingsHash("#/settingsx")).toBeNull();
    expect(parseSettingsHash("#/inbox")).toBeNull();
  });
});

describe("open and close", () => {
  it("opens settings by setting the hash", () => {
    openSettings();
    expect(window.location.hash).toBe(settingsHash("accounts"));
    openSettings("about");
    expect(window.location.hash).toBe("#/settings/about");
  });

  it("closes by clearing the hash and notifying listeners", () => {
    window.history.replaceState(null, "", "/?view=inbox#/settings/about");
    const listener = vi.fn();
    window.addEventListener("hashchange", listener);
    closeSettings();
    window.removeEventListener("hashchange", listener);
    expect(window.location.hash).toBe("");
    expect(`${window.location.pathname}${window.location.search}`).toBe("/?view=inbox");
    expect(listener).toHaveBeenCalledOnce();
  });

  it("leaves other hashes alone when closing", () => {
    window.history.replaceState(null, "", "/#/inbox");
    closeSettings();
    expect(window.location.hash).toBe("#/inbox");
  });
});
