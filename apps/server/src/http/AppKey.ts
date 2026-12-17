import { Context, Effect, Layer, Option, Redacted } from "effect";
import * as NodeCrypto from "node:crypto";
import { ServerConfig } from "../config/ServerConfig.ts";
import { SecretStore } from "../secrets/SecretStore.ts";
import { linkHost } from "./origin.ts";

const SECRET_KEY = "app-key";
const KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export const SIGN_IN_PATH = "/sign-in";
export const SESSION_PATH = "/api/session";
export const KEY_PROTOCOL_PREFIX = "kinglet-key.";

const digest = (value: string) => NodeCrypto.createHash("sha256").update(value).digest();

export const keysInProtocols = (header: string | undefined) =>
  (header ?? "")
    .split(",")
    .map((protocol) => protocol.trim())
    .filter((protocol) => protocol.startsWith(KEY_PROTOCOL_PREFIX))
    .map((protocol) => protocol.slice(KEY_PROTOCOL_PREFIX.length));

export const bearerKey = (header: string | undefined) =>
  /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1];

export class AppKey extends Context.Service<
  AppKey,
  {
    readonly signInUrl: string;
    readonly matches: (candidate: string | null | undefined) => boolean;
  }
>()("kinglet/http/AppKey") {
  static readonly make = (key: string, host: string, port: number) => {
    const expected = digest(key);
    return AppKey.of({
      signInUrl: `http://${linkHost(host)}:${port}${SIGN_IN_PATH}#key=${key}`,
      matches: (candidate) =>
        typeof candidate === "string" && NodeCrypto.timingSafeEqual(digest(candidate), expected),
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
