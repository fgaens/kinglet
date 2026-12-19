import type { RemoteAddress } from "@kinglet/contracts";

export type RemoteRefusal = "funnel" | "host" | "origin";

export const FUNNEL_HEADER = "tailscale-funnel-request";

type Headers = Readonly<Record<string, string | undefined>>;

const normalizedHost = (host: string | undefined) => {
  if (host === undefined || host === "") return null;
  try {
    const url = new URL(`https://${host}`);
    return url.username === "" && url.password === "" && url.pathname === "/" ? url.host : null;
  } catch {
    return null;
  }
};

export const remoteRefusal = (
  address: RemoteAddress,
  method: string,
  headers: Headers,
): RemoteRefusal | null => {
  if (headers[FUNNEL_HEADER] !== undefined) return "funnel";
  if (normalizedHost(headers["host"]) !== address.host) return "host";
  const origin = headers["origin"];
  if (origin !== undefined) return origin === address.origin ? null : "origin";
  const upgrade = headers["upgrade"] !== undefined;
  return upgrade || (method !== "GET" && method !== "HEAD") ? "origin" : null;
};

export const remoteSecurityHeaders = (address: RemoteAddress | null) => ({
  "content-security-policy":
    address === null
      ? "default-src 'none'; frame-ancestors 'none'"
      : `default-src 'self'; script-src 'self'; connect-src ${address.origin} wss://${address.host}; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https:; font-src 'self' data: https:; media-src https:; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-ancestors 'none'`,
  "referrer-policy": "no-referrer",
});
