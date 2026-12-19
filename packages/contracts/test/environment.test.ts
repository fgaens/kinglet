import { describe, expect, it } from "vitest";
import type { ProviderStatus } from "../src/agents.ts";
import type { IsoDateTime } from "../src/baseSchemas.ts";
import {
  EnvironmentDescription,
  automationState,
  environmentNameProblem,
  mostSeriousHold,
  overallStatus,
  parseRunMode,
  type AccountHealth,
  type AccountSyncFailure,
  type AutomationHold,
  type EnvironmentHealth,
} from "../src/environment.ts";
import type { AccountId } from "../src/ids.ts";

const at = "2026-12-18T08:00:00.000Z" as IsoDateTime;

const claude = (available: boolean): ProviderStatus => ({
  kind: "claude",
  label: "Claude",
  installed: true,
  authenticated: available,
  version: "1.0.0",
  message: null,
});

const account = (reason: AccountSyncFailure | null): AccountHealth => ({
  accountId: "a1" as AccountId,
  email: "jane@example.com",
  lastPassAt: at,
  lastSyncedAt: at,
  lastError: reason === null ? null : { message: "Could not sync", at, reason },
});

const usageLimit: AutomationHold = { _tag: "usageLimit", pause: "Weekly limit is 92% used" };

const health = (
  overrides: Partial<Omit<EnvironmentHealth, "status">> = {},
): Omit<EnvironmentHealth, "status"> => ({
  autoTriage: true,
  accounts: [account(null)],
  agents: [claude(true)],
  automation: { state: { _tag: "idle" }, lastTriageAt: null },
  delivery: {
    pending: 0,
    sorting: 0,
    lastProcessedAt: null,
    week: { arrivals: 0, waited: 0, byDeadline: 0, movedAfterAlert: 0, medianSeconds: null },
  },
  ...overrides,
});

describe("environment description", () => {
  it("has exactly the public keys", () => {
    expect(Object.keys(EnvironmentDescription.fields).toSorted()).toEqual(
      ["arch", "id", "name", "os", "runMode", "startedAt", "version"].toSorted(),
    );
  });

  it("counts unknown run modes as standalone", () => {
    expect(["app", "background", "standalone", "APP", "", undefined].map(parseRunMode)).toEqual([
      "app",
      "background",
      "standalone",
      "standalone",
      "standalone",
      "standalone",
    ]);
  });
});

describe("environment names", () => {
  it.each([
    ["Home Mac", null],
    ["  Home Mac  ", null],
    ["x".repeat(64), null],
    ["", "A name is required."],
    ["   ", "A name is required."],
    ["x".repeat(65), "Use at most 64 characters."],
    ["Home\u0000Mac", "Remove the control characters."],
    ["Home\tMac", "Remove the control characters."],
    ["Home\u0085Mac", "Remove the control characters."],
  ])("checks %j", (name, problem) => {
    expect(environmentNameProblem(name)).toBe(problem);
  });
});

describe("automation state", () => {
  it.each<[string, Parameters<typeof automationState>[0], ReturnType<typeof automationState>]>([
    ["off wins", { autoTriage: false, working: true, holds: [usageLimit] }, { _tag: "off" }],
    ["working", { autoTriage: true, working: true, holds: [usageLimit] }, { _tag: "working" }],
    ["idle", { autoTriage: true, working: false, holds: [] }, { _tag: "idle" }],
    [
      "two accounts disagree",
      { autoTriage: true, working: false, holds: [usageLimit] },
      { _tag: "held", hold: usageLimit },
    ],
    [
      "agent error beats usage limit",
      { autoTriage: true, working: false, holds: [usageLimit, { _tag: "agentError" }] },
      { _tag: "held", hold: { _tag: "agentError" } },
    ],
    [
      "no agent beats everything",
      {
        autoTriage: true,
        working: false,
        holds: [{ _tag: "agentError" }, { _tag: "noAgent" }, usageLimit],
      },
      { _tag: "held", hold: { _tag: "noAgent" } },
    ],
  ])("%s", (_, input, expected) => {
    expect(automationState(input)).toEqual(expected);
  });

  it("finds no hold in an empty list", () => {
    expect(mostSeriousHold([])).toBeNull();
  });
});

describe("overall status", () => {
  it.each<[string, Omit<EnvironmentHealth, "status">, EnvironmentHealth["status"]]>([
    ["everything working", health(), "ok"],
    ["no accounts", health({ accounts: [] }), "ok"],
    ["triage off without an agent", health({ autoTriage: false, agents: [] }), "ok"],
    [
      "triage off",
      health({ autoTriage: false, automation: { state: { _tag: "off" }, lastTriageAt: null } }),
      "ok",
    ],
    ["working", health({ automation: { state: { _tag: "working" }, lastTriageAt: at } }), "ok"],
    ["a failed pass", health({ accounts: [account(null), account("failed")] }), "degraded"],
    [
      "usage limit",
      health({ automation: { state: { _tag: "held", hold: usageLimit }, lastTriageAt: null } }),
      "degraded",
    ],
    [
      "agent error",
      health({
        automation: { state: { _tag: "held", hold: { _tag: "agentError" } }, lastTriageAt: null },
      }),
      "degraded",
    ],
    ["needs a new sign-in", health({ accounts: [account("signInRequired")] }), "attention"],
    ["mailbox gone", health({ accounts: [account("notFound")] }), "attention"],
    ["no agent before any mail", health({ agents: [claude(false)] }), "attention"],
    ["no provider at all", health({ agents: [] }), "attention"],
    [
      "held without an agent",
      health({
        automation: { state: { _tag: "held", hold: { _tag: "noAgent" } }, lastTriageAt: null },
      }),
      "attention",
    ],
    [
      "attention beats degraded",
      health({
        accounts: [account("failed"), account("signInRequired")],
        automation: { state: { _tag: "held", hold: usageLimit }, lastTriageAt: null },
      }),
      "attention",
    ],
  ])("%s", (_, input, expected) => {
    expect(overallStatus(input)).toBe(expected);
  });
});
