import * as NodeFs from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_HERE_TEXT, LinkDeviceScreen } from "../src/components/shell/LinkDeviceScreen.tsx";
import { applyAppearance, APPEARANCE_KEY, serializeAppearance } from "../src/lib/appearance.ts";
import {
  defaultDeviceName,
  INSTALL_HINTS,
  installHint,
  workerAllowed,
  type Platform,
} from "../src/lib/homeScreen.ts";
import type { DeviceApi } from "../src/rpc/device.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const read = (path: string) => NodeFs.readFileSync(new URL(path, import.meta.url));

const page = new DOMParser().parseFromString(read("../index.html").toString(), "text/html");

const agents = {
  iPhoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  iPadSafari:
    "Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  iPadAsMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  iPhoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  iPhoneEdge:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.2903.68 Mobile/15E148 Safari/605.1.15",
  iPhoneFirefox:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
  iPhoneChatApp:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ChatApp/412.0",
  iPhoneHomeScreen:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  macElectron:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Kinglet/0.1.0 Chrome/140.0.7339.41 Electron/45.5.0 Safari/537.36",
};

const platform = (overrides: Partial<Platform>): Platform => ({
  userAgent: agents.iPhoneSafari,
  touchPoints: 5,
  installed: false,
  appleStandalone: true,
  secure: true,
  ...overrides,
});

const pngSize = (bytes: Buffer) => ({
  width: bytes.readUInt32BE(16),
  height: bytes.readUInt32BE(20),
  alpha: bytes[25] === 4 || bytes[25] === 6,
});

describe("page head", () => {
  const meta = (name: string) =>
    [...page.head.querySelectorAll(`meta[name="${name}"]`)].map((tag) => ({
      media: tag.getAttribute("media"),
      content: tag.getAttribute("content"),
    }));

  it("links the manifest and the touch icon", () => {
    expect(page.head.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(
      "/manifest.webmanifest",
    );
    expect(page.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe(
      "/apple-touch-icon.png",
    );
  });

  it("names the app and keeps the status bar legible in light and dark", () => {
    expect(meta("apple-mobile-web-app-title")).toEqual([{ media: null, content: "Kinglet" }]);
    expect(meta("apple-mobile-web-app-status-bar-style")).toEqual([
      { media: null, content: "default" },
    ]);
    expect(meta("theme-color")).toEqual([
      { media: "(prefers-color-scheme: light)", content: "#fcfcfc" },
      { media: "(prefers-color-scheme: dark)", content: "#100f11" },
    ]);
  });

  it("sets the theme colors before the appearance script runs", () => {
    const order = [...page.head.children].map(
      (element) => element.getAttribute("name") ?? element.getAttribute("src"),
    );
    expect(order.lastIndexOf("theme-color")).toBeLessThan(order.indexOf("/appearance.js"));
  });

  it("shows the logo and Connecting… until the app renders", () => {
    const splash = page.querySelector("#root > #splash");
    expect(splash?.getAttribute("role")).toBe("status");
    expect(splash?.textContent?.trim()).toBe("Connecting…");
    expect(splash?.querySelector("img")?.getAttribute("src")).toBe("/icon.svg");
    expect(page.body.querySelectorAll("script:not([src])")).toHaveLength(0);
  });
});

describe("manifest and icons", () => {
  const manifest = JSON.parse(read("../public/manifest.webmanifest").toString()) as {
    readonly [key: string]: unknown;
    readonly icons: ReadonlyArray<{
      readonly src: string;
      readonly sizes: string;
      readonly type: string;
      readonly purpose?: string;
    }>;
  };

  it("installs at the Inbox as a standalone app named Kinglet", () => {
    expect(manifest).toMatchObject({
      id: "/",
      start_url: "/",
      scope: "/",
      display: "standalone",
      name: "Kinglet",
      short_name: "Kinglet",
      theme_color: "#fcfcfc",
      background_color: "#fcfcfc",
    });
  });

  it("offers 192 and 512 pixel icons and a maskable one", () => {
    expect(manifest.icons.map((icon) => [icon.sizes, icon.purpose ?? "any"])).toEqual([
      ["192x192", "any"],
      ["512x512", "any"],
      ["512x512", "maskable"],
    ]);
    for (const icon of manifest.icons) {
      const size = Number(icon.sizes.split("x")[0]);
      expect(icon.type).toBe("image/png");
      expect(pngSize(read(`../public${icon.src}`))).toMatchObject({ width: size, height: size });
    }
    const maskable = manifest.icons.find((icon) => icon.purpose === "maskable");
    expect(pngSize(read(`../public${maskable?.src}`)).alpha).toBe(false);
  });

  it("has an opaque 180 pixel touch icon", () => {
    expect(pngSize(read("../public/apple-touch-icon.png"))).toEqual({
      width: 180,
      height: 180,
      alpha: false,
    });
  });
});

describe("theme color", () => {
  const script = read("../public/appearance.js").toString();
  let tags: ReadonlyArray<HTMLMetaElement> = [];

  beforeEach(() => {
    tags = [...page.head.querySelectorAll('meta[name="theme-color"]')].map((tag) => {
      const copy = document.createElement("meta");
      copy.name = "theme-color";
      copy.setAttribute("media", tag.getAttribute("media") ?? "");
      copy.content = tag.getAttribute("content") ?? "";
      document.head.append(copy);
      return copy;
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: () => ({ matches: false }),
    });
  });

  afterEach(() => {
    for (const tag of tags) tag.remove();
    localStorage.clear();
    Reflect.deleteProperty(window, "matchMedia");
    document.documentElement.removeAttribute("style");
    document.documentElement.className = "";
  });

  const colors = () => tags.map((tag) => tag.content);

  it("follows a theme picked by hand before the app starts", () => {
    localStorage.setItem(APPEARANCE_KEY, serializeAppearance({ mode: "dark", theme: "nord" }));
    new Function(script)();
    expect(colors()).toEqual(["#2e3440", "#2e3440"]);
    localStorage.setItem(APPEARANCE_KEY, serializeAppearance({ mode: "light", theme: "nord" }));
    new Function(script)();
    expect(colors()).toEqual(["#eceff4", "#eceff4"]);
  });

  it("keeps one color per system theme in system mode", () => {
    localStorage.setItem(APPEARANCE_KEY, serializeAppearance({ mode: "system", theme: "nord" }));
    new Function(script)();
    expect(colors()).toEqual(["#eceff4", "#2e3440"]);
  });

  it("keeps the page's colors without a stored appearance", () => {
    new Function(script)();
    expect(colors()).toEqual(["#fcfcfc", "#100f11"]);
  });

  it("follows the appearance chosen in Settings", () => {
    applyAppearance({ mode: "dark", theme: "github" }, false);
    expect(colors()).toEqual(["#0d1117", "#0d1117"]);
    applyAppearance({ mode: "system", theme: "github" }, false);
    expect(colors()).toEqual(["#ffffff", "#0d1117"]);
  });
});

describe("install hint", () => {
  it.each([
    ["Safari on iPhone", agents.iPhoneSafari, 5, "safari"],
    ["Safari on iPad", agents.iPadSafari, 5, "safari"],
    ["Safari on an iPad that reports a Mac", agents.iPadAsMac, 5, "safari"],
    ["Chrome on iPhone", agents.iPhoneChrome, 5, "otherBrowser"],
    ["Edge on iPhone", agents.iPhoneEdge, 5, "otherBrowser"],
    ["Firefox on iPhone", agents.iPhoneFirefox, 5, "otherBrowser"],
    ["a view inside a chat app", agents.iPhoneChatApp, 5, "inApp"],
    ["Safari on a Mac", agents.macSafari, 0, null],
    ["the desktop app", agents.macElectron, 0, null],
  ] as const)("for %s", (_name, userAgent, touchPoints, hint) => {
    expect(installHint(platform({ userAgent, touchPoints }))).toBe(hint);
  });

  it("is not shown in the installed app", () => {
    expect(installHint(platform({ userAgent: agents.iPhoneHomeScreen, installed: true }))).toBe(
      null,
    );
    expect(installHint(platform({ userAgent: agents.iPadAsMac, installed: true }))).toBe(null);
  });

  it("words each browser's way to the Home Screen", () => {
    expect(INSTALL_HINTS.safari).toContain("tap Share, then Add to Home Screen");
    expect(INSTALL_HINTS.otherBrowser).toContain("open the browser's Share menu");
    expect(INSTALL_HINTS.inApp).toBe(
      "This view can't add Kinglet to the Home Screen. Open this address in Safari.",
    );
  });
});

describe("default device names", () => {
  it("names the installed app after the device", () => {
    expect(
      defaultDeviceName(platform({ userAgent: agents.iPhoneHomeScreen, installed: true })),
    ).toBe("Kinglet on iPhone");
    expect(defaultDeviceName(platform({ userAgent: agents.iPadSafari, installed: true }))).toBe(
      "Kinglet on iPad",
    );
    expect(defaultDeviceName(platform({ userAgent: agents.iPadAsMac, installed: true }))).toBe(
      "Kinglet on iPad",
    );
  });

  it("names a browser after the browser", () => {
    expect(defaultDeviceName(platform({}))).toBe("Safari on iPhone");
    expect(defaultDeviceName(platform({ userAgent: agents.iPadAsMac }))).toBe("Safari on iPad");
    expect(
      defaultDeviceName(platform({ userAgent: agents.macSafari, touchPoints: 0, installed: true })),
    ).toBe("Safari on macOS");
  });
});

describe("worker registration", () => {
  it.each([
    ["the installed app on the remote address", platform({ installed: true }), true],
    [
      "a Mac web app added to the Dock",
      platform({ userAgent: agents.macSafari, touchPoints: 0, installed: true }),
      true,
    ],
    ["a Safari tab", platform({}), false],
    ["a desktop browser tab", platform({ userAgent: agents.macSafari, touchPoints: 0 }), false],
    ["the administrative address", platform({ installed: true, secure: false }), false],
    [
      "the desktop app",
      platform({ userAgent: agents.macElectron, touchPoints: 0, installed: true }),
      false,
    ],
  ] as const)("in %s: %s", (_name, where, allowed) => {
    expect(workerAllowed(where)).toBe(allowed);
  });
});

describe("link screen hint", () => {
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

  const api: DeviceApi = {
    request: vi.fn(),
    status: vi.fn(),
    collect: vi.fn(),
    renew: vi.fn(),
    signOut: vi.fn(),
  };

  it("says to add Kinglet to the Home Screen first and can link here instead", () => {
    act(() =>
      root.render(
        <LinkDeviceScreen
          api={api}
          defaultName="Safari on iPhone"
          hint="safari"
          onLinked={vi.fn()}
        />,
      ),
    );
    expect(container.textContent).toContain(INSTALL_HINTS.safari);
    expect(container.querySelector("form")).toBeNull();
    const linkHere = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === LINK_HERE_TEXT,
    );
    expect(LINK_HERE_TEXT).toBe("Link in this browser instead");
    act(() => linkHere?.click());
    expect(container.textContent).not.toContain(INSTALL_HINTS.safari);
    expect(container.querySelector<HTMLInputElement>("#link-device-name")?.value).toBe(
      "Safari on iPhone",
    );
  });

  it("shows the name form at once without a hint", () => {
    act(() =>
      root.render(
        <LinkDeviceScreen api={api} defaultName="Kinglet on iPad" hint={null} onLinked={vi.fn()} />,
      ),
    );
    expect(container.querySelector<HTMLInputElement>("#link-device-name")?.value).toBe(
      "Kinglet on iPad",
    );
    expect(container.textContent).not.toContain("Home Screen");
  });
});
