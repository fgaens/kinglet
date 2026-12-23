import type {
  AccessTokenCreated,
  AccessTokenId,
  AgentAccess,
  IsoDateTime,
} from "@kinglet/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentAccessContent,
  lastUseLabel,
} from "../src/components/settings/AgentAccessSection.tsx";
import { sectionEntries } from "../src/components/settings/SettingsOverlay.tsx";
import { parseSettingsHash, settingsGroups } from "../src/lib/settingsRoute.ts";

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

const now = new Date("2026-12-14T12:00:00.000Z");
const url = "http://127.0.0.1:4870/mcp";

const token = {
  id: "t1" as AccessTokenId,
  name: "Claude Code",
  level: "read" as const,
  createdAt: "2026-12-14T09:00:00.000Z" as IsoDateTime,
  lastUsedAt: null,
};

const created: AccessTokenCreated = { token: "kinglet_abc123", info: token };

const content = (
  access: AgentAccess | null,
  overrides: Partial<Parameters<typeof AgentAccessContent>[0]> = {},
) => (
  <AgentAccessContent
    access={access}
    created={null}
    busy={false}
    error={null}
    now={now}
    onCreate={vi.fn()}
    onRevoke={vi.fn()}
    onDone={vi.fn()}
    {...overrides}
  />
);

const nameField = () => container.querySelector<HTMLInputElement>("#access-name")!;
const createButton = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const button = (label: string) =>
  [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label || candidate.ariaLabel === label,
  )!;

const type = (text: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(nameField(), text);
    nameField().dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("External agents section", () => {
  it("sits under Connections after Accounts and has a deep link", () => {
    expect(settingsGroups[3]).toEqual({
      heading: "Connections",
      sections: ["accounts", "access", "environments"],
    });
    expect(sectionEntries.access.label).toBe("External agents");
    expect(parseSettingsHash("#/settings/access")).toBe("access");
  });

  it("shows a loading note until the tokens arrive", () => {
    render(content(null));
    expect(container.textContent).toBe("Loading…");
  });

  it("shows the endpoint and says when no agent has access", () => {
    render(content({ url, tokens: [] }));
    expect(container.textContent).toContain(url);
    expect(container.textContent).toContain("No agent has access.");
    expect(container.textContent).toContain("No token can send mail or delete it for good");
  });

  it("says when the endpoint is not available", () => {
    render(content({ url: null, tokens: [] }));
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "The mail endpoint is not available right now.",
    );
  });

  it("lists tokens with their level and last use", () => {
    render(
      content({
        url,
        tokens: [
          token,
          {
            ...token,
            id: "t2" as AccessTokenId,
            name: "Codex",
            level: "triage",
            lastUsedAt: "2026-11-02T08:00:00.000Z" as IsoDateTime,
          },
        ],
      }),
    );
    const rows = [...container.querySelectorAll("li")].map((row) => row.textContent);
    expect(rows[0]).toContain("Claude Code");
    expect(rows[0]).toContain("Read only · never used");
    expect(rows[1]).toContain("Codex");
    expect(rows[1]).toContain("Triage · last used");
    expect(lastUseLabel({ lastUsedAt: null }, now)).toBe("never used");
  });

  it("creates a token from a trimmed name and the chosen level", () => {
    const onCreate = vi.fn();
    render(content({ url, tokens: [] }, { onCreate }));
    expect(createButton().disabled).toBe(true);
    type("   ");
    expect(createButton().disabled).toBe(true);
    type("  Claude Code ");
    expect(createButton().disabled).toBe(false);
    act(() => createButton().click());
    expect(onCreate).toHaveBeenCalledWith("Claude Code", "read");
    act(() => container.querySelector<HTMLInputElement>('input[value="triage"]')!.click());
    act(() => createButton().click());
    expect(onCreate).toHaveBeenLastCalledWith("Claude Code", "triage");
  });

  it("offers Clean up and says what it allows", () => {
    const onCreate = vi.fn();
    render(content({ url, tokens: [{ ...token, level: "cleanup" }] }, { onCreate }));
    expect(container.querySelector("li")?.textContent).toContain("Clean up · never used");
    const options = [...container.querySelectorAll('[role="radiogroup"] label')];
    expect(options.map((option) => option.querySelector("input")?.value)).toEqual([
      "read",
      "triage",
      "cleanup",
    ]);
    const cleanup = options.find((option) => option.textContent?.startsWith("Clean up"));
    expect(cleanup?.textContent).toContain("move mail to Trash and unsubscribe");
    expect(cleanup?.textContent).toContain("Never sends mail or deletes it for good");
    type("Claude Code");
    act(() => container.querySelector<HTMLInputElement>('input[value="cleanup"]')!.click());
    act(() => createButton().click());
    expect(onCreate).toHaveBeenCalledWith("Claude Code", "cleanup");
  });

  it("shows the token once with the setup commands", () => {
    const onDone = vi.fn();
    render(content({ url, tokens: [token] }, { created, onDone }));
    const text = container.textContent ?? "";
    expect(text).toContain("Token for Claude Code");
    expect(text).toContain("will not show this token again");
    expect(text).toContain(
      `claude mcp add --transport http kinglet ${url} --header "Authorization: Bearer kinglet_abc123"`,
    );
    expect(text).toContain("export KINGLET_TOKEN=kinglet_abc123");
    expect(text).toContain(
      `codex mcp add kinglet --url ${url} --bearer-token-env-var KINGLET_TOKEN`,
    );
    act(() => button("Done").click());
    expect(onDone).toHaveBeenCalled();
    render(content({ url, tokens: [token] }));
    expect(container.textContent).not.toContain("kinglet_abc123");
  });

  it("shows the new token without commands when there is no endpoint", () => {
    render(content({ url: null, tokens: [token] }, { created }));
    const text = container.textContent ?? "";
    expect(text).toContain("kinglet_abc123");
    expect(text).not.toContain("claude mcp add");
    expect(text).toContain("there is no command to show");
  });

  it("revokes a token and shows a failure", () => {
    const onRevoke = vi.fn();
    render(content({ url, tokens: [token] }, { onRevoke, error: "Could not revoke the token" }));
    act(() => button("Revoke Claude Code").click());
    expect(onRevoke).toHaveBeenCalledWith("t1");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not revoke the token",
    );
  });
});
