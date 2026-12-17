import { Context, Effect, Layer, Option, Redacted } from "effect";
import * as NodeCrypto from "node:crypto";
import { ServerConfig } from "../config/ServerConfig.ts";
import { SecretStore } from "../secrets/SecretStore.ts";
import { linkHost } from "./origin.ts";

const SECRET_KEY = "app-key";
const KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

export const SIGN_IN_PATH = "/sign-in";
export const SESSION_PATH = "/api/session";

const digest = (value: string) => NodeCrypto.createHash("sha256").update(value).digest();

export const cookieValue = (header: string | undefined, name: string) => {
  for (const part of (header ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator !== -1 && part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return undefined;
};

export class AppKey extends Context.Service<
  AppKey,
  {
    readonly signInUrl: string;
    readonly matches: (candidate: string | null | undefined) => boolean;
    readonly signedIn: (cookieHeader: string | undefined) => boolean;
    readonly setCookie: string;
  }
>()("kinglet/http/AppKey") {
  static readonly make = (key: string, host: string, port: number) => {
    const expected = digest(key);
    const cookieName = `kinglet_key_${port}`;
    const matches = (candidate: string | null | undefined) =>
      typeof candidate === "string" && NodeCrypto.timingSafeEqual(digest(candidate), expected);
    return AppKey.of({
      signInUrl: `http://${linkHost(host)}:${port}${SIGN_IN_PATH}?key=${key}`,
      matches,
      signedIn: (cookieHeader) => matches(cookieValue(cookieHeader, cookieName)),
      setCookie: `${cookieName}=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
    });
  };

  static readonly layer = Layer.effect(
    AppKey,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const secrets = yield* SecretStore;
      const stored = Option.filter(
        Option.map(yield* secrets.get(SECRET_KEY), (value) => Redacted.value(value).trim()),
        (value) => KEY_FORMAT.test(value),
      );
      const key = Option.isSome(stored)
        ? stored.value
        : NodeCrypto.randomBytes(32).toString("base64url");
      if (Option.isNone(stored)) yield* secrets.set(SECRET_KEY, Redacted.make(key));
      return AppKey.make(key, config.host, config.port);
    }),
  );
}
