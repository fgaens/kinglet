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
