import { isValidEmail } from "@kinglet/contracts";

export type UnsubscribeTarget =
  | { readonly method: "oneClick"; readonly url: string }
  | { readonly method: "link"; readonly url: string }
  | {
      readonly method: "mail";
      readonly address: string;
      readonly subject: string;
      readonly body: string;
    };

const DEFAULT_TEXT = "unsubscribe";
const MAX_TEXT = 500;

const entries = (header: string) =>
  [...header.matchAll(/<([^<>]+)>/g)].map((match) => (match[1] ?? "").replace(/\s+/g, ""));

const httpsUrl = (entry: string) => {
  if (!/^https:/i.test(entry) || !URL.canParse(entry)) return null;
  const url = new URL(entry);
  return url.protocol === "https:" && url.username === "" && url.password === "" ? url.href : null;
};

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const singleLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

const mailTarget = (entry: string): UnsubscribeTarget | null => {
  if (!/^mailto:/i.test(entry)) return null;
  const rest = entry.slice("mailto:".length);
  const queryAt = rest.indexOf("?");
  const recipients = queryAt === -1 ? rest : rest.slice(0, queryAt);
  const query = queryAt === -1 ? "" : rest.slice(queryAt + 1);
  const address = decode(recipients.split(",")[0] ?? "").trim();
  if (!isValidEmail(address)) return null;
  const params = new Map(
    query
      .split("&")
      .filter((pair) => pair !== "")
      .map((pair) => {
        const equals = pair.indexOf("=");
        const key = equals === -1 ? pair : pair.slice(0, equals);
        const value = equals === -1 ? "" : pair.slice(equals + 1);
        return [key.toLowerCase(), decode(value)] as const;
      }),
  );
  return {
    method: "mail",
    address,
    subject: singleLine(params.get("subject") ?? "").slice(0, MAX_TEXT) || DEFAULT_TEXT,
    body: (params.get("body") ?? "").trim().slice(0, MAX_TEXT) || DEFAULT_TEXT,
  };
};

export const parseUnsubscribe = (
  listUnsubscribe: string | null,
  listUnsubscribePost: string | null,
): UnsubscribeTarget | null => {
  if (listUnsubscribe === null) return null;
  const listed = entries(listUnsubscribe);
  const url = listed.map(httpsUrl).find((candidate) => candidate !== null) ?? null;
  const oneClick = /^\s*List-Unsubscribe\s*=\s*One-Click\s*$/i.test(listUnsubscribePost ?? "");
  if (url !== null && oneClick) return { method: "oneClick", url };
  const mail = listed.map(mailTarget).find((candidate) => candidate !== null) ?? null;
  if (mail !== null) return mail;
  return url === null ? null : { method: "link", url };
};

export const headerValue = (
  lines: ReadonlyArray<{ readonly key: string; readonly line: string }>,
  name: string,
) => {
  const found = lines.find((entry) => entry.key === name);
  if (found === undefined) return null;
  return found.line.slice(found.line.indexOf(":") + 1).replace(/\r?\n[ \t]+/g, " ");
};

export const decodeTarget = (json: string | null): UnsubscribeTarget | null => {
  if (json === null) return null;
  try {
    const value = JSON.parse(json) as UnsubscribeTarget | null;
    return value !== null && typeof value === "object" && "method" in value ? value : null;
  } catch {
    return null;
  }
};

export const targetLabel = (target: UnsubscribeTarget) =>
  target.method === "mail"
    ? target.address
    : target.method === "link"
      ? target.url
      : new URL(target.url).host;
