import { Context, Effect, Layer, Option, Redacted } from "effect";
import * as NodeCrypto from "node:crypto";
import * as NodeFs from "node:fs/promises";
import * as NodePath from "node:path";
import { ServerConfig } from "../config/ServerConfig.ts";

const validKey = /^[A-Za-z0-9._-]+$/;

export class SecretStore extends Context.Service<
  SecretStore,
  {
    readonly get: (key: string) => Effect.Effect<Option.Option<Redacted.Redacted<string>>>;
    readonly set: (key: string, value: Redacted.Redacted<string>) => Effect.Effect<void>;
    readonly remove: (key: string) => Effect.Effect<void>;
  }
>()("kinglet/secrets/SecretStore") {
  static readonly make = (dir: string) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => NodeFs.mkdir(dir, { recursive: true, mode: 0o700 }));
      yield* Effect.promise(() => NodeFs.chmod(dir, 0o700));
      const fileFor = (key: string) =>
        validKey.test(key)
          ? Effect.succeed(NodePath.join(dir, key))
          : Effect.die(new Error(`Invalid secret key: ${key}`));

      const get = Effect.fn("SecretStore.get")(function* (key: string) {
        const file = yield* fileFor(key);
        const content = yield* Effect.tryPromise(() => NodeFs.readFile(file, "utf8")).pipe(
          Effect.option,
        );
        return Option.map(content, Redacted.make);
      });

      const set = Effect.fn("SecretStore.set")(function* (
        key: string,
        value: Redacted.Redacted<string>,
      ) {
        const file = yield* fileFor(key);
        const temp = `${file}.${NodeCrypto.randomUUID()}.tmp`;
        yield* Effect.promise(async () => {
          try {
            const handle = await NodeFs.open(temp, "wx", 0o600);
            try {
              await handle.writeFile(Redacted.value(value));
              await handle.sync();
            } finally {
              await handle.close();
            }
            await NodeFs.rename(temp, file);
          } catch (cause) {
            await NodeFs.rm(temp, { force: true });
            throw cause;
          }
        });
      });

      const remove = Effect.fn("SecretStore.remove")(function* (key: string) {
        const file = yield* fileFor(key);
        yield* Effect.promise(() => NodeFs.rm(file, { force: true }));
      });

      return SecretStore.of({ get, set, remove });
    });

  static readonly layer = Layer.effect(
    SecretStore,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      return yield* SecretStore.make(NodePath.join(config.homeDir, "secrets"));
    }),
  );
}
