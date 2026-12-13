import { Clock, Data, Effect, Option, Redacted } from "effect";

export class OAuthTokenError extends Data.TaggedError("OAuthTokenError")<{
  readonly reason: "invalidGrant" | "unreachable" | "protocol";
  readonly message: string;
  readonly cause?: unknown;
}> {}

export interface TokenSet {
  readonly accessToken: Redacted.Redacted<string>;
  readonly refreshToken: Option.Option<Redacted.Redacted<string>>;
  readonly expiresAt: number;
  readonly idToken: Option.Option<string>;
}

interface TokenResponse {
  readonly access_token?: unknown;
  readonly refresh_token?: unknown;
  readonly expires_in?: unknown;
  readonly id_token?: unknown;
  readonly error?: unknown;
  readonly error_description?: unknown;
}

const asString = (value: unknown) =>
  typeof value === "string" && value !== "" ? Option.some(value) : Option.none<string>();

export const requestToken = (tokenUrl: string, params: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        fetch(tokenUrl, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
          },
          body: new URLSearchParams(params).toString(),
          signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
        }),
      catch: (cause) =>
        new OAuthTokenError({
          reason: "unreachable",
          message: "Could not reach the sign-in service",
          cause,
        }),
    });
    const body = yield* Effect.tryPromise({
      try: () => response.json() as Promise<TokenResponse>,
      catch: (cause) =>
        new OAuthTokenError({
          reason: "protocol",
          message: `The sign-in service answered ${response.status} without a token`,
          cause,
        }),
    });
    if (!response.ok || body.error !== undefined) {
      const code = Option.getOrElse(asString(body.error), () => `HTTP ${response.status}`);
      const description = Option.getOrElse(asString(body.error_description), () => code);
      return yield* new OAuthTokenError({
        reason: code === "invalid_grant" ? "invalidGrant" : "protocol",
        message: description,
      });
    }
    const accessToken = asString(body.access_token);
    if (Option.isNone(accessToken)) {
      return yield* new OAuthTokenError({
        reason: "protocol",
        message: "The sign-in service did not return an access token",
      });
    }
    const now = yield* Clock.currentTimeMillis;
    const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 3600;
    const tokens: TokenSet = {
      accessToken: Redacted.make(accessToken.value),
      refreshToken: Option.map(asString(body.refresh_token), Redacted.make),
      expiresAt: now + expiresIn * 1000,
      idToken: asString(body.id_token),
    };
    return tokens;
  });

export interface IdTokenClaims {
  readonly email: string | null;
  readonly name: string | null;
}

export const readIdToken = (idToken: string): IdTokenClaims => {
  const payload = idToken.split(".")[1];
  if (payload === undefined) return { email: null, name: null };
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    const text = (key: string) => {
      const value = claims[key];
      return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
    };
    const preferred = text("preferred_username");
    return {
      email: text("email") ?? (preferred?.includes("@") === true ? preferred : null),
      name: text("name"),
    };
  } catch {
    return { email: null, name: null };
  }
};
