const LOOPBACK_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];
const UNSPECIFIED_HOSTS = new Set(["", "0.0.0.0", "::", "[::]"]);

const hostnameOf = (host: string): string | null => {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return null;
  }
};

export const allowedHostnames = (listenHost: string): ReadonlySet<string> => {
  const names = new Set(LOOPBACK_HOSTNAMES);
  const trimmed = listenHost.trim();
  if (UNSPECIFIED_HOSTS.has(trimmed)) return names;
  const configured = hostnameOf(trimmed.includes(":") ? `[${trimmed}]` : trimmed);
  if (configured !== null) names.add(configured);
  return names;
};

export const linkHost = (listenHost: string): string => {
  const trimmed = listenHost.trim();
  if (UNSPECIFIED_HOSTS.has(trimmed)) return "127.0.0.1";
  return trimmed.includes(":") && !trimmed.startsWith("[") ? `[${trimmed}]` : trimmed;
};

export const isLoopbackHost = (listenHost: string): boolean =>
  allowedHostnames(listenHost).size === LOOPBACK_HOSTNAMES.length &&
  !UNSPECIFIED_HOSTS.has(listenHost.trim());

export const isAllowedHost = (host: string | undefined, allowed: ReadonlySet<string>): boolean => {
  if (host === undefined || host === "") return false;
  const hostname = hostnameOf(host);
  return hostname !== null && allowed.has(hostname);
};

export const isAllowedOrigin = (
  origin: string | undefined,
  host: string | undefined,
  allowed: ReadonlySet<string>,
): boolean => {
  if (!isAllowedHost(host, allowed)) return false;
  if (origin === undefined || origin === "") return true;
  try {
    const url = new URL(origin);
    return url.host === host?.toLowerCase() && allowed.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
};
