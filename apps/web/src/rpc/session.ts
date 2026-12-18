const STORAGE_KEY = "kinglet-key";
const KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const SIGN_IN_PATH = "/sign-in";
const SESSION_PATH = "/api/session";

export const takeKeyFromUrl = (target: Window = window) => {
  if (target.location.pathname !== SIGN_IN_PATH) return;
  const key = new URLSearchParams(target.location.hash.slice(1)).get("key");
  if (key !== null && KEY_FORMAT.test(key)) target.localStorage.setItem(STORAGE_KEY, key);
  target.history.replaceState(null, "", "/");
};

export const storedKey = (storage: Storage = localStorage) => storage.getItem(STORAGE_KEY);

export const socketProtocols = (key: string | null) =>
  key === null ? ["kinglet"] : ["kinglet", `kinglet-key.${key}`];

export const clientProtocols = (linked: boolean, storage: Storage = localStorage) =>
  socketProtocols(linked ? null : storedKey(storage));

export const isSignedOut = (
  key: string | null,
  request: typeof fetch = (input, init) => fetch(input, init),
) =>
  key === null
    ? Promise.resolve(true)
    : request(SESSION_PATH, {
        cache: "no-store",
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(5_000),
      }).then(
        (response) => response.status === 401,
        () => false,
      );
