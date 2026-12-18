import {
  parseRemoteAddress,
  REMOTE_PROBE_PATH,
  RemoteAccessError,
  remotePortProblem,
  type IsoDateTime,
  type RemoteAccess as RemoteAccessValue,
  type RemoteAccessInput,
  type RemoteAccessSetting,
  type RemoteAccessUnavailable,
  type RemoteAddress,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Schema, Semaphore, SubscriptionRef } from "effect";
import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs/promises";
import * as NodePath from "node:path";
import { ServerConfig } from "../config/ServerConfig.ts";
import { isLoopbackHost } from "../http/origin.ts";
import { writeAtomically } from "../settings/ServerSettings.ts";
import { RemoteListener } from "./RemoteListener.ts";

export const REMOTE_ACCESS_FILE = "remote-access.json";

export type ProbeResponse =
  | { readonly status: number; readonly body: string }
  | { readonly error: string };

export interface RemoteAccessOptions {
  readonly fetchProbe: (url: string) => Effect.Effect<ProbeResponse>;
}

export interface RemoteRoute extends RemoteAddress {
  readonly port: number;
}

const StoredRemoteAccess = Schema.Struct({
  url: Schema.optional(Schema.String),
  port: Schema.optional(Schema.Int),
  enabled: Schema.optional(Schema.Boolean),
  instance: Schema.optional(Schema.String),
  moved: Schema.optional(Schema.Boolean),
});
type StoredRemoteAccess = typeof StoredRemoteAccess.Type;

const decodeStored = Schema.decodeUnknownOption(StoredRemoteAccess);

const PROBE_TIMEOUT_MS = 5_000;

export const fetchProbe = (url: string): Effect.Effect<ProbeResponse> =>
  Effect.tryPromise(async () => {
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return { status: response.status, body: await response.text() };
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed({
        error: error.cause instanceof Error ? error.cause.message : String(error.cause),
      }),
    ),
  );

const readStored = (file: string) =>
  Effect.tryPromise(() => NodeFs.readFile(file, "utf8")).pipe(
    Effect.map((text) => decodeStored(JSON.parse(text))),
    Effect.catchCause(() => Effect.succeed(Option.none<StoredRemoteAccess>())),
  );

const settingOf = (stored: StoredRemoteAccess): RemoteAccessSetting | null => {
  if (stored.url === undefined || stored.port === undefined) return null;
  const address = parseRemoteAddress(stored.url);
  if (typeof address === "string" || remotePortProblem(stored.port) !== null) return null;
  return { url: address.origin, port: stored.port, enabled: stored.enabled ?? false };
};

const now = () => new Date().toISOString() as IsoDateTime;

const unreachableMessage = (response: ProbeResponse) => {
  if ("error" in response) return `The address could not be reached: ${response.error}`;
  if (response.status === 403)
    return "The address answered 403. It may forward to Kinglet's own port instead of the remote listener.";
  return `The address answered ${response.status} and does not reach this host's remote listener.`;
};

const make = (options: RemoteAccessOptions) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const listener = yield* RemoteListener;
    const file = NodePath.join(config.dataDir, REMOTE_ACCESS_FILE);
    const instance = config.environment.instance;
    const unavailable: RemoteAccessUnavailable | null =
      instance === null ? "noInstance" : isLoopbackHost(config.host) ? null : "exposed";
    const probeToken = NodeCrypto.randomBytes(24).toString("base64url");
    const lock = Semaphore.makeUnsafe(1);

    const writeFailed = (message: string) =>
      new RemoteAccessError({
        reason: "write",
        message: `Could not save remote access: ${message}`,
      });

    const write = (contents: StoredRemoteAccess) =>
      writeAtomically(file, `${JSON.stringify(contents, null, 2)}\n`, writeFailed);

    const erase = Effect.tryPromise({
      try: () => NodeFs.rm(file, { force: true }),
      catch: (cause) => writeFailed(cause instanceof Error ? cause.message : String(cause)),
    });

    const stored = Option.getOrNull(yield* readStored(file));
    let setting = stored === null ? null : settingOf(stored);
    let moved = stored?.moved === true && setting === null;
    if (setting !== null && instance !== null) {
      if (stored?.instance === undefined) {
        yield* Effect.ignore(write({ ...setting, instance }));
      } else if (stored.instance !== instance) {
        setting = null;
        moved = true;
        yield* Effect.ignore(write({ instance, moved: true }));
      }
    }
    if (instance === null) setting = null;

    const listening =
      setting === null ? ({ _tag: "released" } as const) : yield* listener.hold(setting.port);
    if (setting !== null && listening._tag !== "listening") {
      yield* Effect.logWarning(
        listening._tag === "portInUse"
          ? `Remote access port ${setting.port} is in use by another program. Kinglet still serves this computer.`
          : `Remote access could not listen on port ${setting.port}.`,
      );
    }

    const state = yield* SubscriptionRef.make<RemoteAccessValue>({
      setting,
      unavailable,
      listener: listening,
      route: { _tag: "unchecked" },
      funnelSeenAt: null,
      moved,
    });

    const refuse = (reason: RemoteAccessError["reason"], message: string) =>
      Effect.fail(new RemoteAccessError({ reason, message }));

    const requireAvailable = Effect.gen(function* () {
      if (unavailable === "noInstance")
        return yield* refuse(
          "unavailable",
          "Remote access is not available because this computer's hardware identifier could not be read.",
        );
      if (unavailable === "exposed")
        return yield* refuse(
          "unavailable",
          `Remote access needs a loopback-only server. Kinglet listens on ${config.host}; start it without KINGLET_HOST to use remote access.`,
        );
    });

    const requireSetting = Effect.flatMap(SubscriptionRef.get(state), (current) =>
      current.setting === null
        ? refuse("notConfigured", "Remote access is not set up.")
        : Effect.succeed(current.setting),
    );

    const update = (change: (current: RemoteAccessValue) => RemoteAccessValue) =>
      SubscriptionRef.updateAndGet(state, change);

    const turnOn = (input: RemoteAccessInput) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          yield* requireAvailable;
          const address = parseRemoteAddress(input.url);
          if (typeof address === "string") return yield* refuse("invalidAddress", address);
          const portProblem = remotePortProblem(input.port);
          if (portProblem !== null) return yield* refuse("invalidPort", portProblem);
          if (input.port === config.port)
            return yield* refuse(
              "invalidPort",
              `Port ${input.port} is Kinglet's own port on this computer. Choose another one.`,
            );
          const next: RemoteAccessSetting = {
            url: address.origin,
            port: input.port,
            enabled: true,
          };
          yield* write({ ...next, ...(instance === null ? {} : { instance }) });
          const held = yield* listener.hold(next.port);
          return yield* update((current) => ({
            ...current,
            setting: next,
            listener: held,
            route:
              current.setting?.url === next.url && current.setting.port === next.port
                ? current.route
                : { _tag: "unchecked" },
            moved: false,
          }));
        }),
      );

    const turnOff = lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* requireSetting;
        const next = { ...current, enabled: false };
        yield* write({ ...next, ...(instance === null ? {} : { instance }) });
        const held = yield* listener.hold(next.port);
        return yield* update((value) => ({ ...value, setting: next, listener: held }));
      }),
    );

    const remove = lock.withPermits(1)(
      Effect.gen(function* () {
        yield* erase;
        const released = yield* listener.hold(null);
        return yield* update((value) => ({
          ...value,
          setting: null,
          listener: released,
          route: { _tag: "unchecked" },
          funnelSeenAt: null,
          moved: false,
        }));
      }),
    );

    const dismissMoved = lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* SubscriptionRef.get(state);
        if (!current.moved) return current;
        if (current.setting === null) yield* erase;
        return yield* update((value) => ({ ...value, moved: false }));
      }),
    );

    const serving = Effect.map(SubscriptionRef.get(state), (current): RemoteRoute | null => {
      if (current.setting === null || !current.setting.enabled || current.unavailable !== null)
        return null;
      const address = parseRemoteAddress(current.setting.url);
      return typeof address === "string" ? null : { ...address, port: current.setting.port };
    });

    const checkRoute = Effect.gen(function* () {
      const current = yield* requireSetting;
      if (!current.enabled) return yield* refuse("notConfigured", "Remote access is off.");
      const response = yield* options.fetchProbe(`${current.url}${REMOTE_PROBE_PATH}`);
      const reachable =
        "status" in response && response.status === 200 && response.body === probeToken;
      return yield* update((value) =>
        value.setting?.url !== current.url
          ? value
          : {
              ...value,
              route: reachable
                ? { _tag: "reachable", checkedAt: now() }
                : { _tag: "unreachable", checkedAt: now(), message: unreachableMessage(response) },
            },
      );
    });

    const noteFunnel = Effect.asVoid(update((value) => ({ ...value, funnelSeenAt: now() })));

    return {
      get: SubscriptionRef.get(state),
      changes: SubscriptionRef.changes(state),
      turnOn,
      turnOff,
      remove,
      dismissMoved,
      checkRoute,
      serving,
      noteFunnel,
      probeToken,
    };
  });

export class RemoteAccess extends Context.Service<
  RemoteAccess,
  Effect.Success<ReturnType<typeof make>>
>()("kinglet/remote/RemoteAccess") {
  static readonly layerWith = (options: RemoteAccessOptions) =>
    Layer.effect(RemoteAccess, make(options));

  static readonly layer = RemoteAccess.layerWith({ fetchProbe });
}
