import * as Schema from "effect/Schema";
import { ProviderStatus } from "./agents.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { DeliveryHealth } from "./delivery.ts";
import { AccountId } from "./ids.ts";

export const RunMode = Schema.Literals(["app", "background", "standalone"]);
export type RunMode = typeof RunMode.Type;

export const parseRunMode = (value: string | undefined): RunMode =>
  value === "app" || value === "background" ? value : "standalone";

export const ENVIRONMENT_NAME_MAX = 64;

export const environmentNameProblem = (name: string) => {
  const trimmed = name.trim();
  if (trimmed === "") return "A name is required.";
  if ([...trimmed].length > ENVIRONMENT_NAME_MAX)
    return `Use at most ${ENVIRONMENT_NAME_MAX} characters.`;
  if (/\p{Cc}/u.test(trimmed)) return "Remove the control characters.";
  return null;
};

export const EnvironmentDescription = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  runMode: RunMode,
  os: Schema.String,
  arch: Schema.String,
  startedAt: IsoDateTime,
});
export type EnvironmentDescription = typeof EnvironmentDescription.Type;

export const AccountSyncFailure = Schema.Literals(["failed", "signInRequired", "notFound"]);
export type AccountSyncFailure = typeof AccountSyncFailure.Type;

export const AccountSyncError = Schema.Struct({
  message: Schema.String,
  at: IsoDateTime,
  reason: AccountSyncFailure,
});
export type AccountSyncError = typeof AccountSyncError.Type;

export const AccountHealth = Schema.Struct({
  accountId: AccountId,
  email: Schema.String,
  lastPassAt: Schema.NullOr(IsoDateTime),
  lastSyncedAt: Schema.NullOr(IsoDateTime),
  lastError: Schema.NullOr(AccountSyncError),
});
export type AccountHealth = typeof AccountHealth.Type;

export const AutomationHold = Schema.Union([
  Schema.TaggedStruct("noAgent", {}),
  Schema.TaggedStruct("usageLimit", { pause: Schema.String }),
  Schema.TaggedStruct("agentError", {}),
]);
export type AutomationHold = typeof AutomationHold.Type;

export const AutomationState = Schema.Union([
  Schema.TaggedStruct("off", {}),
  Schema.TaggedStruct("working", {}),
  Schema.TaggedStruct("held", { hold: AutomationHold }),
  Schema.TaggedStruct("idle", {}),
]);
export type AutomationState = typeof AutomationState.Type;

export const AutomationHealth = Schema.Struct({
  state: AutomationState,
  lastTriageAt: Schema.NullOr(IsoDateTime),
});
export type AutomationHealth = typeof AutomationHealth.Type;

export const EnvironmentStatus = Schema.Literals(["ok", "degraded", "attention"]);
export type EnvironmentStatus = typeof EnvironmentStatus.Type;

export const EnvironmentHealth = Schema.Struct({
  status: EnvironmentStatus,
  autoTriage: Schema.Boolean,
  accounts: Schema.Array(AccountHealth),
  agents: Schema.Array(ProviderStatus),
  automation: AutomationHealth,
  delivery: DeliveryHealth,
});
export type EnvironmentHealth = typeof EnvironmentHealth.Type;

export const Environment = Schema.Struct({
  description: EnvironmentDescription,
  health: EnvironmentHealth,
});
export type Environment = typeof Environment.Type;

export class EnvironmentError extends Schema.TaggedError<EnvironmentError>()("EnvironmentError", {
  reason: Schema.Literals(["invalid", "write"]),
  message: Schema.String,
}) {}

const holdRank: Record<AutomationHold["_tag"], number> = {
  usageLimit: 1,
  agentError: 2,
  noAgent: 3,
};

export const mostSeriousHold = (holds: Iterable<AutomationHold>) => {
  let worst: AutomationHold | null = null;
  for (const hold of holds) {
    if (worst === null || holdRank[hold._tag] > holdRank[worst._tag]) worst = hold;
  }
  return worst;
};

export const agentAvailable = (status: ProviderStatus) => status.installed && status.authenticated;

export const automationState = (input: {
  readonly autoTriage: boolean;
  readonly working: boolean;
  readonly holds: Iterable<AutomationHold>;
}): AutomationState => {
  if (!input.autoTriage) return { _tag: "off" };
  if (input.working) return { _tag: "working" };
  const hold = mostSeriousHold(input.holds);
  return hold === null ? { _tag: "idle" } : { _tag: "held", hold };
};

export const overallStatus = (health: Omit<EnvironmentHealth, "status">): EnvironmentStatus => {
  const failures = health.accounts.flatMap((account) =>
    account.lastError === null ? [] : [account.lastError.reason],
  );
  const state = health.automation.state;
  const noAgent =
    health.autoTriage &&
    (!health.agents.some(agentAvailable) ||
      (state._tag === "held" && state.hold._tag === "noAgent"));
  if (noAgent || failures.some((reason) => reason !== "failed")) return "attention";
  if (failures.length > 0 || state._tag === "held") return "degraded";
  return "ok";
};
