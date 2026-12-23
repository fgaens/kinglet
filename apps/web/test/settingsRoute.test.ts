import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeSettings,
  openSettings,
  parseSettingsHash,
  settingsHash,
} from "../src/lib/settingsRoute.ts";
import { resetViewport, setViewport, viewports, type Viewport } from "./support/viewport.ts";

afterEach(() => {
  resetViewport();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("parseSettingsHash", () => {
  it("reads the section from the hash", () => {
    expect(parseSettingsHash("#/settings/about")).toBe("about");
    expect(parseSettingsHash("#/settings/accounts")).toBe("accounts");
    expect(parseSettingsHash("#/settings/destinations")).toBe("senders");
    expect(parseSettingsHash("#/settings/screener")).toBe("senders");
    expect(parseSettingsHash("#/settings/automation")).toBe("automation");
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

describe("history outside the compact layout", () => {
  const spies = () => ({
    push: vi.spyOn(window.history, "pushState"),
    replace: vi.spyOn(window.history, "replaceState"),
    back: vi.spyOn(window.history, "back"),
  });

  it.each<readonly [string, Viewport | null]>([
    ["without a media query", null],
    ["at 900×700 with a mouse", viewports.desktopNarrow],
    ["at 1280×800 with a mouse", viewports.desktop],
    ["on an iPad in landscape", viewports.padLandscape],
  ])("opens by setting the hash and closes by replacing it %s", (_name, viewport) => {
    if (viewport !== null) setViewport(viewport);
    window.history.replaceState(null, "", "/?view=inbox");
    const history = spies();
    openSettings();
    openSettings("appearance");
    expect(window.location.hash).toBe("#/settings/appearance");
    expect(history.push).not.toHaveBeenCalled();
    expect(history.replace).not.toHaveBeenCalled();
    closeSettings();
    expect(history.replace).toHaveBeenCalledOnce();
    expect(history.replace).toHaveBeenCalledWith(window.history.state, "", "/?view=inbox");
    expect(history.push).not.toHaveBeenCalled();
    expect(history.back).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
  });
});

describe("history in the compact layout", () => {
  it("pushes Settings, replaces a section switch and goes back on close", () => {
    setViewport(viewports.phonePortrait);
    window.history.replaceState({ kinglet: 1 }, "", "/#/mailboxes");
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    openSettings();
    expect(push).toHaveBeenCalledWith({ kinglet: 2 }, "", "/#/settings/accounts");
    openSettings("about");
    expect(replace).toHaveBeenCalledWith({ kinglet: 2 }, "", "/#/settings/about");
    closeSettings();
    expect(back).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledOnce();
  });

  it("replaces Settings with the list when it was the first entry", () => {
    setViewport(viewports.phonePortrait);
    window.history.replaceState(null, "", "/#/settings/about");
    const back = vi.spyOn(window.history, "back");
    closeSettings();
    expect(back).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
  });
});
