import type {
  AccountHealth,
  AutomationHold,
  AutomationState,
  Environment,
  EnvironmentStatus,
  RunMode,
} from "@kinglet/contracts";
import type { ConnectionState } from "../rpc/client.ts";

export const runModeLabels: Record<RunMode, string> = {
  app: "In this app",
  background: "Background host",
  standalone: "Standalone server",
};

const statusWords: Record<EnvironmentStatus, string> = {
  ok: "working normally",
  degraded: "partly working",
  attention: "needs attention",
};

const connectionWords: Record<ConnectionState, string> = {
  connected: "loading",
  connecting: "connecting",
  disconnected: "disconnected",
  signedOut: "signed out",
};

export type StatusTone = EnvironmentStatus | "unknown";

export const statusDotClass: Record<StatusTone, string> = {
  ok: "bg-success",
  degraded: "bg-warning",
  attention: "bg-danger",
  unknown: "bg-muted",
};

export const environmentStatusView = (
  environment: Environment | null,
  connection: ConnectionState,
): {
  readonly name: string;
  readonly tone: StatusTone;
  readonly label: string;
  readonly state: string | null;
} => {
  const name = environment?.description.name ?? "Kinglet";
  if (connection !== "connected" || environment === null) {
    const words = connectionWords[connection];
    return { name, tone: "unknown", label: `${name}, ${words}`, state: words };
  }
  const status = environment.health.status;
  return { name, tone: status, label: `${name}, ${statusWords[status]}`, state: null };
};

const osLabels: Record<string, string> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
};

export const systemLabel = (os: string, arch: string) => `${osLabels[os] ?? os} · ${arch}`;

export const durationLabel = (from: string, now: Date) => {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(from)) / 60_000));
  if (minutes < 1) return "less than a minute";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
  return `${rest} min`;
};

export const agoLabel = (iso: string | null, now: Date) =>
  iso === null ? "never" : `${durationLabel(iso, now)} ago`;

const failureLabels: Record<NonNullable<AccountHealth["lastError"]>["reason"], string | null> = {
  failed: null,
  signInRequired: "Needs a new sign-in",
  notFound: "Mailbox not found",
};

export const accountErrorLabel = (account: AccountHealth) => {
  if (account.lastError === null) return null;
  const fix = failureLabels[account.lastError.reason];
  return fix === null ? account.lastError.message : `${fix}: ${account.lastError.message}`;
};

const holdLabels: Record<AutomationHold["_tag"], string> = {
  noAgent: "No agent is available",
  usageLimit: "Paused by the usage limits",
  agentError: "The agent reported an error",
};

export const automationLabel = (state: AutomationState) => {
  switch (state._tag) {
    case "off":
      return "Off";
    case "working":
      return "Working";
    case "idle":
      return "Idle";
    case "held":
      return `Held: ${state.hold._tag === "usageLimit" ? state.hold.pause : holdLabels[state.hold._tag]}`;
  }
};
