import {
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
  SettingsError,
  applySettingsPatch,
  type ServerSettingsPatch,
} from "@kinglet/contracts";
import { Context, Effect, Layer, PubSub, Ref, Schema, Semaphore, Stream, type Scope } from "effect";
import * as NodeFs from "node:fs/promises";
import * as NodePath from "node:path";
import { ServerConfig } from "../config/ServerConfig.ts";

export const SETTINGS_FILE = "settings.json";

const decode = Schema.decodeUnknownEffect(ServerSettings);
const encode = Schema.encodeSync(ServerSettings);

export const stripDefaults = (current: unknown, defaults: unknown): unknown => {
  if (
    current !== null &&
    defaults !== null &&
    typeof current === "object" &&
    typeof defaults === "object" &&
    !Array.isArray(current) &&
    !Array.isArray(defaults)
  ) {
    const defaultsRecord = defaults as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(current)) {
      const stripped = stripDefaults(value, defaultsRecord[key]);
      if (stripped !== undefined) next[key] = stripped;
    }
    return Object.keys(next).length > 0 ? next : undefined;
  }
  return JSON.stringify(current) === JSON.stringify(defaults) ? undefined : current;
};

export const settingsFileContents = (settings: ServerSettings) =>
  `${JSON.stringify(stripDefaults(encode(settings), encode(DEFAULT_SERVER_SETTINGS)) ?? {}, null, 2)}\n`;

export const writeAtomically = <E>(
  file: string,
  contents: string,
  onError: (message: string) => E,
) =>
  Effect.tryPromise({
    try: async () => {
      const temp = NodePath.join(
        NodePath.dirname(file),
        `.${NodePath.basename(file)}.${process.pid}.${Date.now()}.tmp`,
      );
      try {
        const handle = await NodeFs.open(temp, "w", 0o600);
        try {
          await handle.writeFile(contents, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        await NodeFs.rename(temp, file);
      } finally {
        await NodeFs.rm(temp, { force: true });
      }
    },
    catch: (cause) => onError(cause instanceof Error ? cause.message : String(cause)),
  });

export interface ServerSettingsStoreShape {
  readonly get: Effect.Effect<ServerSettings>;
  readonly update: (patch: ServerSettingsPatch) => Effect.Effect<ServerSettings, SettingsError>;
  readonly changes: Stream.Stream<ServerSettings>;
  readonly subscribe: Effect.Effect<Stream.Stream<ServerSettings>, never, Scope.Scope>;
}

export const makeServerSettingsStore = (file: string) =>
  Effect.gen(function* () {
    const raw = yield* Effect.tryPromise(() => NodeFs.readFile(file, "utf8")).pipe(Effect.option);
    const initial =
      raw._tag === "None"
        ? DEFAULT_SERVER_SETTINGS
        : yield* Effect.try(() => JSON.parse(raw.value) as unknown).pipe(
            Effect.flatMap(decode),
            Effect.catch((error) =>
              Effect.logWarning(`Ignoring invalid ${SETTINGS_FILE}, using defaults`, error).pipe(
                Effect.as(DEFAULT_SERVER_SETTINGS),
              ),
            ),
          );
    const current = yield* Ref.make(initial);
    const pubsub = yield* PubSub.unbounded<ServerSettings>();
    const lock = Semaphore.makeUnsafe(1);

    const update = (patch: ServerSettingsPatch) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const next = applySettingsPatch(yield* Ref.get(current), patch);
          yield* writeAtomically(
            file,
            settingsFileContents(next),
            (message) => new SettingsError({ message: `Could not save settings: ${message}` }),
          );
          yield* Ref.set(current, next);
          yield* PubSub.publish(pubsub, next);
          return next;
        }),
      );

    return {
      get: Ref.get(current),
      update,
      changes: Stream.fromPubSub(pubsub),
      subscribe: PubSub.subscribe(pubsub).pipe(Effect.map(Stream.fromSubscription)),
    } satisfies ServerSettingsStoreShape;
  });

export class ServerSettingsStore extends Context.Service<
  ServerSettingsStore,
  ServerSettingsStoreShape
>()("kinglet/settings/ServerSettingsStore") {
  static readonly layer = Layer.effect(
    ServerSettingsStore,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      return yield* makeServerSettingsStore(NodePath.join(config.dataDir, SETTINGS_FILE));
    }),
  );
}
