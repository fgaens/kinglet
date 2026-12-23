import type {
  AccountHealth,
  AccountId,
  Environment,
  EnvironmentStatus,
  IsoDateTime,
  RunMode,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EnvironmentsContent } from "../src/components/settings/EnvironmentsSection.tsx";
import { sectionEntries } from "../src/components/settings/SettingsOverlay.tsx";
import { EnvironmentStatusButton } from "../src/components/shell/EnvironmentStatus.tsx";
import { parseSettingsHash, settingsGroups, settingsHash } from "../src/lib/settingsRoute.ts";
import type { ConnectionState } from "../src/rpc/client.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

const render = (element: ReactNode) => act(() => root.render(element));

const now = new Date("2026-12-18T12:00:00.000Z");

const account: AccountHealth = {
  accountId: "a1" as AccountId,
  email: "jane@example.com",
  lastPassAt: "2026-12-18T11:55:00.000Z" as IsoDateTime,
  lastSyncedAt: "2026-12-18T11:55:00.000Z" as IsoDateTime,
  lastError: null,
};

const environment = (
  overrides: {
    readonly name?: string;
    readonly runMode?: RunMode;
    readonly status?: EnvironmentStatus;
    readonly health?: Partial<Environment["health"]>;
  } = {},
): Environment => ({
  description: {
    id: "3f2c8a51-7d4e-4b9a-8c1f-2e6d5a7b9c04",
    name: overrides.name ?? "Home Mac",
    version: "0.1.0",
    runMode: overrides.runMode ?? "background",
    os: "darwin",
    arch: "arm64",
    startedAt: "2026-12-18T09:15:00.000Z" as IsoDateTime,
  },
  health: {
    status: overrides.status ?? "ok",
    autoTriage: true,
    accounts: [account],
    agents: [
      {
        kind: "claude",
        label: "Claude",
        installed: true,
        authenticated: true,
        version: "1.0.0",
        message: null,
      },
      {
        kind: "codex",
        label: "Codex",
        installed: false,
        authenticated: false,
        version: null,
        message: "Install Codex to use Codex",
      },
    ],
    automation: { state: { _tag: "idle" }, lastTriageAt: null },
    delivery: {
      pending: 0,
      sorting: 0,
      lastProcessedAt: null,
      week: { arrivals: 0, waited: 0, byDeadline: 0, movedAfterAlert: 0, medianSeconds: null },
    },
    ...overrides.health,
  },
});

const section = (
  value: Environment | null,
  onRename: (name: string) => Promise<string | null> = vi.fn(async () => null),
  connection: ConnectionState = "connected",
) => (
  <EnvironmentsContent environment={value} connection={connection} now={now} onRename={onRename} />
);

const nameField = () => container.querySelector<HTMLInputElement>("#environment-name")!;

const type = (text: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(nameField(), text);
    nameField().dispatchEvent(new Event("input", { bubbles: true }));
  });

const press = (key: string) =>
  act(async () => {
    nameField().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await Promise.resolve();
  });

const alertText = () => container.querySelector('[role="alert"]')?.textContent;

describe("Environments section", () => {
  it("sits under Connections after External agents and has a deep link", () => {
    expect(settingsGroups[3]).toEqual({
      heading: "Connections",
      sections: ["accounts", "access", "environments"],
    });
    expect(sectionEntries.environments.label).toBe("Environments");
    expect(parseSettingsHash("#/settings/environments")).toBe("environments");
  });

  it("shows the background host with its name, run mode, version and uptime", () => {
    render(section(environment()));
    expect(nameField().value).toBe("Home Mac");
    const text = container.textContent;
    expect(text).toContain("Background host");
    expect(text).toContain("0.1.0");
    expect(text).toContain("macOS · arm64");
    expect(text).toContain("2 h 45 min");
    expect(text).toContain("jane@example.com");
    expect(text).toContain("Last check 5 min ago");
    expect(text).toContain("Claude");
    expect(text).toContain("Available");
    expect(text).toContain("Install Codex to use Codex");
    expect(text).toContain("None since the host started");
  });

  it.each<[RunMode, string]>([
    ["app", "In this app"],
    ["background", "Background host"],
    ["standalone", "Standalone server"],
  ])("labels run mode %s", (runMode, label) => {
    render(section(environment({ runMode })));
    expect(container.textContent).toContain(label);
  });

  it("saves a new name with Enter", async () => {
    const onRename = vi.fn(async () => null);
    render(section(environment(), onRename));
    type("Office Mac");
    await press("Enter");
    expect(onRename).toHaveBeenCalledWith("Office Mac");
    render(section(environment({ name: "Office Mac" }), onRename));
    expect(nameField().value).toBe("Office Mac");
  });

  it("restores the previous name with Esc", async () => {
    const onRename = vi.fn(async () => null);
    render(section(environment(), onRename));
    type("Office Mac");
    await press("Escape");
    expect(nameField().value).toBe("Home Mac");
    expect(onRename).not.toHaveBeenCalled();
  });

  it("says a name is required and keeps the stored one", async () => {
    const onRename = vi.fn(async () => null);
    render(section(environment(), onRename));
    type("");
    await press("Enter");
    expect(alertText()).toBe("A name is required.");
    expect(onRename).not.toHaveBeenCalled();
    await press("Escape");
    expect(nameField().value).toBe("Home Mac");
  });

  it("shows a name that is too long and a failed save under the field", async () => {
    const onRename = vi.fn(async () => "Could not save the name: disk full");
    render(section(environment(), onRename));
    type("x".repeat(65));
    await press("Enter");
    expect(alertText()).toBe("Use at most 64 characters.");
    type("Office Mac");
    await press("Enter");
    expect(alertText()).toBe("Could not save the name: disk full");
    expect(nameField().value).toBe("Office Mac");
  });

  it("shows the name without a way to rename it on a paired device", () => {
    render(
      <EnvironmentsContent
        environment={environment()}
        connection="connected"
        now={now}
        onRename={null}
      />,
    );
    expect(container.textContent).toContain("Home Mac");
    expect(container.querySelector("#environment-name")).toBeNull();
    expect(container.querySelector("input")).toBeNull();
  });

  it("shows held automation with the pause text", () => {
    render(
      section(
        environment({
          status: "degraded",
          health: {
            automation: {
              state: {
                _tag: "held",
                hold: { _tag: "usageLimit", pause: "Weekly limit is 92% used" },
              },
              lastTriageAt: "2026-12-18T11:30:00.000Z" as IsoDateTime,
            },
          },
        }),
      ),
    );
    expect(container.textContent).toContain("Held: Weekly limit is 92% used");
    expect(container.textContent).toContain("30 min ago, since the host started");
    expect(container.textContent).toContain("Home Mac, partly working");
  });

  it("links to Settings → Automation when no agent is available", () => {
    const base = environment({ status: "attention" });
    render(
      section({
        ...base,
        health: {
          ...base.health,
          agents: base.health.agents.map((agent) => ({ ...agent, authenticated: false })),
        },
      }),
    );
    expect(alertText()).toContain("No agent is available");
    const link = container.querySelector<HTMLAnchorElement>('a[href="#/settings/automation"]');
    expect(link?.textContent).toBe("Settings → Automation");
  });

  it("says which account needs a new sign-in", () => {
    render(
      section(
        environment({
          status: "attention",
          health: {
            accounts: [
              {
                ...account,
                lastError: {
                  message: "Sign in again",
                  at: "2026-12-18T11:58:00.000Z" as IsoDateTime,
                  reason: "signInRequired",
                },
              },
            ],
          },
        }),
      ),
    );
    expect(container.textContent).toContain("Needs a new sign-in: Sign in again");
    expect(container.textContent).toContain("Home Mac, needs attention");
  });

  it("loads until the first value arrives and names a lost connection", () => {
    render(section(null));
    expect(container.textContent).toBe("Loading…");
    render(section(null, undefined, "signedOut"));
    expect(container.textContent).toBe("Not connected: Kinglet, signed out.");
  });

  it("wraps its rows instead of scrolling sideways at phone width", () => {
    render(section(environment()));
    expect(nameField().className).toContain("w-full");
    expect(nameField().className).toContain("min-w-0");
    for (const row of container.querySelectorAll("dl > div")) {
      expect(row.className).toContain("flex-wrap");
    }
    for (const element of container.querySelectorAll("*")) {
      expect(element.getAttribute("class") ?? "").not.toMatch(/(^|\s)(min-)?w-(\[|[1-9])/);
    }
  });
});

describe("environment status in the sidebar", () => {
  const status = (value: Environment | null, connection: ConnectionState = "connected") => {
    const onOpen = vi.fn();
    render(<EnvironmentStatusButton environment={value} connection={connection} onOpen={onOpen} />);
    const button = container.querySelector("button")!;
    return { button, dot: button.querySelector("span")!, onOpen };
  };

  it.each<[EnvironmentStatus, string, string]>([
    ["ok", "bg-success", "Home Mac, working normally"],
    ["degraded", "bg-warning", "Home Mac, partly working"],
    ["attention", "bg-danger", "Home Mac, needs attention"],
  ])("shows %s", (value, dot, label) => {
    const shown = status(environment({ status: value }));
    expect(shown.button.textContent).toBe("Home Mac");
    expect(shown.button.getAttribute("aria-label")).toBe(label);
    expect(shown.dot.className).toContain(dot);
  });

  it("opens Settings → Environments", () => {
    const shown = status(environment({ status: "attention" }));
    act(() => shown.button.click());
    expect(shown.onOpen).toHaveBeenCalledOnce();
    expect(settingsHash("environments")).toBe("#/settings/environments");
  });

  it.each<[Environment | null, ConnectionState, string]>([
    [null, "connecting", "Kinglet, connecting"],
    [null, "connected", "Kinglet, loading"],
    [environment(), "signedOut", "Home Mac, signed out"],
    [environment(), "disconnected", "Home Mac, disconnected"],
  ])("greys out while %#", (value, connection, label) => {
    const shown = status(value, connection);
    expect(shown.button.getAttribute("aria-label")).toBe(label);
    expect(shown.dot.className).toContain("bg-muted");
  });
});
