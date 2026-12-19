import { readFileSync } from "node:fs";
import { writePrivate } from "../../host/profile.ts";
import { decideNavigation, type NavigationDecision } from "./navigation.ts";

export const remotePartition = "persist:remote-host";
export const devicePath = "/api/device";
export const signOutPath = "/api/device/sign-out";

export interface SavedHost {
  readonly url: string;
  readonly environmentId: string | null;
  readonly name: string | null;
  readonly lastContactAt: string | null;
}

export interface RemoteHostFile {
  readonly selected: "local" | "remote";
  readonly host: SavedHost | null;
}

export interface Environment {
  readonly id: string;
  readonly name: string;
}

export type RemoteAnswer =
  | { readonly state: "linked"; readonly environment: Environment }
  | { readonly state: "unlinked" }
  | { readonly state: "unreachable"; readonly reason: string };

export type FirstLaunch = "local" | "quit" | { readonly url: string };

export const noRemoteHost: RemoteHostFile = { selected: "local", host: null };

export const newHost = (url: string): SavedHost => ({
  url,
  environmentId: null,
  name: null,
  lastContactAt: null,
});

export const hostLabel = (host: Pick<SavedHost, "url" | "name">) =>
  host.name ?? new URL(host.url).host;

export const isLoopbackHost = (hostname: string) => {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "0.0.0.0" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (host === "[::1]" || host === "[::]") return true;
  return /^\[::ffff:(7f[0-9a-f]{2}:[0-9a-f]{1,4}|0:0)\]$/.test(host);
};

const parse = (url: string) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

export type AddressCheck =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: string };

export const parseHostAddress = (input: string): AddressCheck => {
  const text = input.trim();
  if (text === "") return { ok: false, error: "Enter the address of the Kinglet host." };
  const url = parse(
    /^[a-z][a-z\d+.-]*:/i.test(text) && text.includes("//") ? text : "https://" + text,
  );
  if (url === null || url.hostname === "")
    return {
      ok: false,
      error: "Enter an address such as https://home-mac.tailnet-example.ts.net.",
    };
  if (url.protocol !== "https:") return { ok: false, error: "Use the host's https address." };
  if (url.username !== "" || url.password !== "")
    return { ok: false, error: "Remove the user name and password from the address." };
  if (isLoopbackHost(url.hostname))
    return { ok: false, error: "Use the host's address on your tailnet, not this Mac." };
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "")
    return { ok: false, error: "Use only the address, without a path." };
  return { ok: true, url: url.origin };
};

const optionalString = (value: unknown) =>
  value === null || value === undefined ? null : typeof value === "string" ? value : undefined;

const parseSavedHost = (raw: unknown): SavedHost | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record["url"] !== "string") return null;
  const address = parseHostAddress(record["url"]);
  const environmentId = optionalString(record["environmentId"]);
  const name = optionalString(record["name"]);
  const lastContactAt = optionalString(record["lastContactAt"]);
  if (!address.ok || address.url !== record["url"]) return null;
  if (environmentId === undefined || name === undefined || lastContactAt === undefined) return null;
  if (lastContactAt !== null && Number.isNaN(Date.parse(lastContactAt))) return null;
  return { url: address.url, environmentId, name, lastContactAt };
};

export const parseRemoteHost = (raw: unknown): RemoteHostFile => {
  if (typeof raw !== "object" || raw === null) return noRemoteHost;
  const record = raw as Record<string, unknown>;
  const host = parseSavedHost(record["host"]);
  return { selected: record["selected"] === "remote" && host ? "remote" : "local", host };
};

export const readRemoteHost = (file: string) => {
  try {
    return parseRemoteHost(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return noRemoteHost;
  }
};

export const writeRemoteHost = (file: string, value: RemoteHostFile) => writePrivate(file, value);

export const deviceAnswer = (status: number, body: unknown): RemoteAnswer => {
  if (status === 401) return { state: "unlinked" };
  if (status === 200 && typeof body === "object" && body !== null) {
    const environment = (body as Record<string, unknown>)["environment"];
    if (typeof environment === "object" && environment !== null) {
      const { id, name } = environment as Record<string, unknown>;
      if (typeof id === "string" && id !== "" && typeof name === "string")
        return { state: "linked", environment: { id, name } };
    }
    return { state: "unreachable", reason: "The address does not answer like a Kinglet host." };
  }
  if (status === 403)
    return {
      state: "unreachable",
      reason: "The host refused this address. Check Remote access in its Settings → Environments.",
    };
  if (status === 503) return { state: "unreachable", reason: "Remote access is off on the host." };
  if (status === 404)
    return { state: "unreachable", reason: "The address does not answer like a Kinglet host." };
  return { state: "unreachable", reason: "The host answered with status " + status + "." };
};

export type Reconciliation =
  | { readonly kind: "keep"; readonly host: SavedHost }
  | { readonly kind: "replace"; readonly host: SavedHost }
  | { readonly kind: "mismatch" };

export const reconcile = (
  saved: SavedHost | null,
  url: string,
  environment: Environment,
  now: string,
): Reconciliation => {
  const host = { url, environmentId: environment.id, name: environment.name, lastContactAt: now };
  if (saved === null || saved.environmentId === null || saved.environmentId === environment.id)
    return { kind: "keep", host };
  return saved.url === url ? { kind: "mismatch" } : { kind: "replace", host };
};

export const lastContactText = (at: string | null) =>
  at === null
    ? "Kinglet has not reached this host yet."
    : "Last reached " +
      new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) +
      ".";

export type RemoteRequest = "allow" | "block" | "unconfirmed";

export const remoteRequest = (
  url: string,
  active: { readonly origin: string; readonly confirmed: boolean } | null,
): RemoteRequest => {
  const target = parse(url);
  if (target === null || isLoopbackHost(target.hostname)) return "block";
  if (target.protocol !== "wss:" && target.protocol !== "ws:") return "allow";
  if (active === null || target.host !== new URL(active.origin).host) return "allow";
  return active.confirmed ? "allow" : "unconfirmed";
};

export const remoteNavigation = (url: string, origin: string): NavigationDecision => {
  const target = parse(url);
  if (target !== null && isLoopbackHost(target.hostname)) return "block";
  return decideNavigation(url, origin);
};

export const signOutScript = `fetch(${JSON.stringify(signOutPath)}, { method: "POST", credentials: "same-origin", cache: "no-store" }).then((response) => response.ok || response.status === 401, () => false)`;
