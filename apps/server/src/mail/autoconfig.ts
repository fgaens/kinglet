import {
  providerPresets,
  type ConnectionSecurity,
  type PresetId,
  type ServerEndpoint,
} from "@kinglet/contracts";

export interface AutoconfigSettings {
  readonly imap: ServerEndpoint;
  readonly smtp: ServerEndpoint;
  readonly username: string;
}

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

export const domainOf = (email: string) => {
  const parts = email.trim().toLowerCase().split("@");
  const domain = parts.length === 2 && parts[0] !== "" ? (parts[1] ?? "") : "";
  return DOMAIN.test(domain) ? domain : null;
};

const securities: Record<string, ConnectionSecurity> = { SSL: "tls", STARTTLS: "starttls" };

const blocks = (xml: string, element: string, type: string) =>
  [...xml.matchAll(new RegExp(`<${element}\\b([^>]*)>([\\s\\S]*?)</${element}>`, "gi"))]
    .filter((match) => new RegExp(`\\btype\\s*=\\s*["']${type}["']`, "i").test(match[1] ?? ""))
    .map((match) => match[2] ?? "");

const field = (block: string, name: string) =>
  new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`, "i").exec(block)?.[1] ?? "";

const fill = (value: string, email: string) => {
  const [local = "", domain = ""] = email.split("@");
  return value
    .replaceAll("%EMAILADDRESS%", email)
    .replaceAll("%EMAILLOCALPART%", local)
    .replaceAll("%EMAILDOMAIN%", domain);
};

const server = (block: string, email: string) => {
  const host = fill(field(block, "hostname"), email).toLowerCase();
  const port = Number(field(block, "port"));
  const security = securities[field(block, "socketType").toUpperCase()];
  if (!DOMAIN.test(host) || !Number.isInteger(port) || port < 1 || port > 65_535) return null;
  if (security === undefined) return null;
  const username = fill(field(block, "username"), email);
  return { endpoint: { host, port, security } satisfies ServerEndpoint, username };
};

const first = (xml: string, element: string, type: string, email: string) => {
  for (const block of blocks(xml, element, type)) {
    const found = server(block, email);
    if (found !== null) return found;
  }
  return null;
};

export const parseAutoconfig = (xml: string, email: string): AutoconfigSettings | null => {
  const address = email.trim().toLowerCase();
  const incoming = first(xml, "incomingServer", "imap", address);
  const outgoing = first(xml, "outgoingServer", "smtp", address);
  if (incoming === null || outgoing === null) return null;
  const username =
    incoming.username === address || incoming.username.includes("%") ? "" : incoming.username;
  return { imap: incoming.endpoint, smtp: outgoing.endpoint, username };
};

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

export const presetForMx = (hosts: ReadonlyArray<string>): PresetId | null => {
  for (const host of hosts) {
    const name = host.toLowerCase().replace(/\.$/, "");
    const preset = providerPresets.find((entry) =>
      entry.mxDomains.some((domain) => under(name, domain)),
    );
    if (preset !== undefined) return preset.id;
  }
  return null;
};

export const presetForImapHost = (host: string): PresetId | null =>
  providerPresets.find((entry) => entry.imap?.host === host)?.id ?? null;

export const mxParents = (hosts: ReadonlyArray<string>, domain: string) => {
  const parents = new Set<string>();
  for (const host of hosts) {
    const labels = host.toLowerCase().replace(/\.$/, "").split(".");
    for (const size of [3, 2]) {
      if (labels.length > size) parents.add(labels.slice(-size).join("."));
    }
  }
  parents.delete(domain);
  return [...parents].filter((parent) => DOMAIN.test(parent));
};

export const autoconfigUrls = (domain: string, mxHosts: ReadonlyArray<string>) => [
  `https://autoconfig.${domain}/mail/config-v1.1.xml`,
  `https://${domain}/.well-known/autoconfig/mail/config-v1.1.xml`,
  `https://autoconfig.thunderbird.net/v1.1/${domain}`,
  ...mxParents(mxHosts, domain).map(
    (parent) => `https://autoconfig.thunderbird.net/v1.1/${parent}`,
  ),
];
