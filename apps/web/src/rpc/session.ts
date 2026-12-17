import { Effect } from "effect";

export const SIGN_IN_PATH = "/sign-in";
const SESSION_PATH = "/api/session";

export const isSignedOut = (request: typeof fetch) =>
  request(SESSION_PATH, { cache: "no-store", signal: AbortSignal.timeout(5_000) }).then(
    (response) => response.status === 401,
    () => false,
  );

export const signInWhenSignedOut = (
  request: typeof fetch = (input, init) => fetch(input, init),
  open: (path: string) => void = (path) => window.location.assign(path),
) =>
  Effect.promise(() => isSignedOut(request)).pipe(
    Effect.flatMap((signedOut) =>
      signedOut ? Effect.sync(() => open(SIGN_IN_PATH)) : Effect.void,
    ),
  );
