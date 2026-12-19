export const RECONNECTING_AFTER_MS = 2_000;
export const OFFLINE_AFTER_MS = 10_000;
export const RELOAD_AFTER_HIDDEN_MS = 30_000;
export const LAST_HOST_EVERY_MS = 60_000;

export const LAST_HOST_KEY = "kinglet.lastHost";

export type ConnectionNotice =
  | { readonly _tag: "none" }
  | { readonly _tag: "reconnecting"; readonly lastContact: number | null }
  | { readonly _tag: "offline"; readonly lastContact: number | null };

export const noNotice: ConnectionNotice = { _tag: "none" };

export const noticeFor = (input: {
  readonly online: boolean;
  readonly downFor: number | null;
  readonly lastContact: number | null;
}): ConnectionNotice => {
  const { online, downFor, lastContact } = input;
  if (!online || (downFor !== null && downFor >= OFFLINE_AFTER_MS))
    return { _tag: "offline", lastContact };
  if (downFor !== null && downFor >= RECONNECTING_AFTER_MS)
    return { _tag: "reconnecting", lastContact };
  return noNotice;
};

export const contactTime = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export interface LastHost {
  readonly hostName: string;
  readonly environmentId: string;
  readonly lastContact: string;
}

export const rememberHost = (host: LastHost, storage: Storage = window.localStorage) => {
  try {
    storage.setItem(LAST_HOST_KEY, JSON.stringify(host));
  } catch {
    return;
  }
};

export const forgetHost = (storage: Storage = window.localStorage) => {
  try {
    storage.removeItem(LAST_HOST_KEY);
  } catch {
    return;
  }
};

export const readLastHost = (storage: Storage = window.localStorage): LastHost | null => {
  try {
    const value: unknown = JSON.parse(storage.getItem(LAST_HOST_KEY) ?? "null");
    if (typeof value !== "object" || value === null) return null;
    const { hostName, environmentId, lastContact } = value as Record<string, unknown>;
    if (typeof hostName !== "string" || typeof lastContact !== "string") return null;
    if (Number.isNaN(Date.parse(lastContact))) return null;
    return {
      hostName,
      environmentId: typeof environmentId === "string" ? environmentId : "",
      lastContact,
    };
  } catch {
    return null;
  }
};
