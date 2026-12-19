import { describe, expect, it, vi } from "vitest";
import { backgroundHint, recoveryActions, remoteMenuItems } from "../src/remoteMenu.ts";
import type { SavedHost } from "../src/remoteHost.ts";

const homeMac: SavedHost = {
  url: "https://kinglet.tail1234.ts.net",
  environmentId: "env-home",
  name: "Home Mac",
  lastContactAt: null,
};

const items = (input: { remote?: boolean; host?: SavedHost | null; background?: boolean }) =>
  remoteMenuItems({
    remote: input.remote ?? false,
    host: input.host ?? null,
    background: input.background ?? false,
    enabled: true,
    onThisMac: vi.fn(),
    onSavedHost: vi.fn(),
    onConnect: vi.fn(),
    onForget: vi.fn(),
  }).map(({ label, enabled, checked }) => ({ label, enabled, checked }));

describe("remoteMenuItems", () => {
  it("offers This Mac and Connect to Existing Host without a saved host", () => {
    expect(items({})).toEqual([
      { label: "This Mac", enabled: true, checked: true },
      { label: "Connect to Existing Host…", enabled: true, checked: undefined },
    ]);
  });

  it("shows the saved host and Forget", () => {
    expect(items({ remote: true, host: homeMac })).toEqual([
      { label: "This Mac", enabled: true, checked: false },
      { label: "Home Mac", enabled: true, checked: true },
      { label: "Connect to Existing Host…", enabled: true, checked: undefined },
      { label: "Forget Home Mac…", enabled: true, checked: undefined },
    ]);
    expect(items({ host: { ...homeMac, name: null } })[1]?.label).toBe("kinglet.tail1234.ts.net");
  });

  it("disables connecting while Run in Background is on and says why", () => {
    expect(items({ host: homeMac, background: true })).toEqual([
      { label: "This Mac", enabled: true, checked: true },
      { label: "Home Mac", enabled: false, checked: false },
      { label: "Connect to Existing Host…", enabled: false, checked: undefined },
      { label: backgroundHint, enabled: false, checked: undefined },
      { label: "Forget Home Mac…", enabled: true, checked: undefined },
    ]);
  });
});

describe("recoveryActions", () => {
  it("offers Use This Mac only for a remote host", () => {
    expect(recoveryActions({ remote: true, background: false })).toEqual([
      "Retry",
      "Use This Mac",
      "Quit",
    ]);
    expect(recoveryActions({ remote: false, background: true })).toEqual([
      "Retry",
      "Turn Off…",
      "Quit",
    ]);
    expect(recoveryActions({ remote: false, background: false })).toEqual(["Retry", "Quit"]);
  });
});
