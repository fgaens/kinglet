import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IsoDateTime } from "@kinglet/contracts";
import {
  AboutContent,
  licenseUrl,
  repositoryUrl,
} from "../src/components/settings/AboutSection.tsx";
import {
  SettingsOverlay,
  SettingsPanel,
  type SectionEntry,
} from "../src/components/settings/SettingsOverlay.tsx";
import { LazySettingsOverlay } from "../src/components/shell/LazyParts.tsx";
import { Info } from "lucide-react";
import { shortcutFor } from "../src/hooks/useMailShortcuts.ts";
import type { MessageActions } from "../src/hooks/useMessageActions.ts";
import type { SettingsSection } from "../src/lib/settingsRoute.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const sections: Record<SettingsSection, SectionEntry> = {
  accounts: { label: "Accounts", icon: Info, component: () => <p>Accounts body</p> },
  senders: { label: "Senders", icon: Info, component: () => <p>Senders body</p> },
  automation: { label: "Automation", icon: Info, component: () => <p>Automation body</p> },
  notifications: {
    label: "Notifications",
    icon: Info,
    component: () => <p>Notifications body</p>,
  },
  assistant: { label: "Assistant", icon: Info, component: () => <p>Assistant body</p> },
  access: { label: "External agents", icon: Info, component: () => <p>External agents body</p> },
  environments: {
    label: "Environments",
    icon: Info,
    component: () => <p>Environments body</p>,
  },
  appearance: { label: "Appearance", icon: Info, component: () => <p>Appearance body</p> },
  about: { label: "About", icon: Info, component: () => <p>About body</p> },
};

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
  window.history.replaceState(null, "", "/");
});

const render = (element: ReactNode) => act(() => root.render(element));

describe("SettingsPanel", () => {
  it("renders nothing while closed", () => {
    render(
      <SettingsPanel section={null} sections={sections} onSelect={vi.fn()} onClose={vi.fn()} />,
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows the section nav and the selected section", () => {
    render(
      <SettingsPanel section="about" sections={sections} onSelect={vi.fn()} onClose={vi.fn()} />,
    );
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Settings");
    expect(dialog?.textContent).toContain("About body");
    expect(dialog?.querySelector('[aria-current="page"]')?.textContent).toBe("About");
  });

  it("groups the nav like T3 Code, with Preferences first and About last", () => {
    render(
      <SettingsPanel section="about" sections={sections} onSelect={vi.fn()} onClose={vi.fn()} />,
    );
    const nav = document.querySelector('nav[aria-label="Settings sections"]');
    const groups = [...(nav?.querySelectorAll('[role="group"]') ?? [])].map((group) => ({
      heading: document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent,
      items: [...group.querySelectorAll("button")].map((button) => button.textContent),
    }));
    expect(groups).toEqual([
      { heading: "Preferences", items: ["Notifications", "Appearance"] },
      { heading: "Agents", items: ["Assistant", "Automation"] },
      { heading: "Mail", items: ["Senders"] },
      { heading: "Connections", items: ["Accounts", "External agents", "Environments"] },
      { heading: "More", items: ["About"] },
    ]);
    const hidden = [...(nav?.querySelectorAll("h3.sr-only") ?? [])].map((h) => h.textContent);
    expect(hidden).toEqual(["Preferences", "More"]);
  });

  it("selects a section from the nav", () => {
    const onSelect = vi.fn();
    render(
      <SettingsPanel section="about" sections={sections} onSelect={onSelect} onClose={vi.fn()} />,
    );
    act(() => document.querySelector<HTMLButtonElement>('[aria-current="page"]')?.click());
    expect(onSelect).toHaveBeenCalledWith("about");
    act(() =>
      [
        ...document.querySelectorAll<HTMLButtonElement>(
          'nav[aria-label="Settings sections"] button',
        ),
      ]
        .find((button) => button.textContent === "Accounts")
        ?.click(),
    );
    expect(onSelect).toHaveBeenCalledWith("accounts");
  });

  it("closes with the close button", () => {
    const onClose = vi.fn();
    render(
      <SettingsPanel section="about" sections={sections} onSelect={vi.fn()} onClose={onClose} />,
    );
    act(() =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]')?.click(),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes with Escape", () => {
    const onClose = vi.fn();
    render(
      <SettingsPanel section="about" sections={sections} onSelect={vi.fn()} onClose={onClose} />,
    );
    act(() => {
      document
        .querySelector('[role="dialog"]')
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("SettingsOverlay", () => {
  it("keeps the Assistant editor mounted until Settings closes", () => {
    const entries = {
      ...sections,
      assistant: { ...sections.assistant, component: () => <textarea aria-label="Instructions" /> },
    };
    const show = (section: SettingsSection | null) =>
      render(
        <SettingsPanel section={section} sections={entries} onSelect={vi.fn()} onClose={vi.fn()} />,
      );
    const field = () => document.querySelector<HTMLTextAreaElement>('[aria-label="Instructions"]')!;
    show("assistant");
    field().value = "Keep this draft";
    show("automation");
    expect(field().closest("[hidden]")).not.toBeNull();
    show("assistant");
    expect(field().value).toBe("Keep this draft");
    show(null);
    show("assistant");
    expect(field().value).toBe("");
  });
  it("follows the hash route", () => {
    render(<SettingsOverlay />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    act(() => {
      window.location.hash = "#/settings/about";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    act(() =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]')?.click(),
    );
    expect(window.location.hash).toBe("");
  });
});

describe("LazySettingsOverlay", () => {
  it("loads nothing until Settings opens", () => {
    render(<LazySettingsOverlay />);
    expect(container.innerHTML).toBe("");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it("opens Settings from a deep link", async () => {
    window.history.replaceState(null, "", "/#/settings/about");
    render(<LazySettingsOverlay />);
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("About");
    act(() =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]')?.click(),
    );
    expect(window.location.hash).toBe("");
  });

  it("opens Settings from a link followed later", async () => {
    render(<LazySettingsOverlay />);
    act(() => {
      window.location.hash = "#/settings/appearance";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await vi.waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    });
  });
});

describe("AboutContent", () => {
  const info = {
    version: "0.1.0",
    dataDir: "/Users/jane/.kinglet",
    startedAt: "2026-12-13T09:00:00.000Z" as IsoDateTime,
  };

  it("shows the version, data folder and links", () => {
    const html = renderToStaticMarkup(<AboutContent info={info} />);
    expect(html).toContain("0.1.0");
    expect(html).toContain("/Users/jane/.kinglet");
    expect(html).toContain(`href="${repositoryUrl}"`);
    expect(html).toContain(`href="${licenseUrl}"`);
    expect(repositoryUrl).toBe("https://github.com/fgaens/kinglet");
  });

  it("shows placeholders while the server info loads", () => {
    const html = renderToStaticMarkup(<AboutContent info={null} />);
    expect(html).not.toContain("Copy data folder path");
    expect(html).toContain("…");
  });
});

describe("settings shortcut", () => {
  const press = (key: string, modifiers = {}) => ({
    key,
    target: document.body,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...modifiers,
  });

  it("opens settings with a comma", () => {
    shortcutFor(press(","), {} as MessageActions)?.();
    expect(window.location.hash).toBe("#/settings/accounts");
  });

  it("leaves Cmd+, to the desktop menu", () => {
    expect(shortcutFor(press(",", { metaKey: true }), {} as MessageActions)).toBeNull();
  });
});
