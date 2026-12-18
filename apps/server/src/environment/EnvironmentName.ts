import { ENVIRONMENT_NAME_MAX, EnvironmentError, environmentNameProblem } from "@kinglet/contracts";
import { Context, type Duration, Effect, Layer, Option, Semaphore, SubscriptionRef } from "effect";
import * as NodeFs from "node:fs/promises";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { runCommand } from "../agents/cli.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { writeAtomically } from "../settings/ServerSettings.ts";

export const ENVIRONMENT_FILE = "environment.json";
export const COMPUTER_NAME_TIMEOUT: Duration.Input = "2 seconds";

export interface EnvironmentNameOptions {
  readonly computerName: Effect.Effect<string | null>;
  readonly hostName: () => string;
  readonly timeout: Duration.Input;
}

const fit = (name: string) =>
  [...name.replace(/\p{Cc}/gu, "").trim()].slice(0, ENVIRONMENT_NAME_MAX).join("").trim();

export const hostNameWithoutLocal = (hostName: string) => fit(hostName.replace(/\.local\.?$/i, ""));

export const scutilComputerName = runCommand(
  "/usr/sbin/scutil",
  ["--get", "ComputerName"],
  2_000,
).pipe(Effect.map((result) => (result.code === 0 ? result.stdout : null)));

export const defaultEnvironmentName = (options: EnvironmentNameOptions) =>
  options.computerName.pipe(
    Effect.timeoutOption(options.timeout),
    Effect.map((found) => {
      const name = fit(Option.getOrNull(found) ?? "");
      return name === "" ? hostNameWithoutLocal(options.hostName()) || "Kinglet" : name;
    }),
  );

const readStoredName = (file: string) =>
  Effect.tryPromise(() => NodeFs.readFile(file, "utf8")).pipe(
    Effect.map((text) => {
      const parsed: unknown = JSON.parse(text);
      const name =
        typeof parsed === "object" && parsed !== null && "name" in parsed ? parsed.name : null;
      return typeof name === "string" && environmentNameProblem(name) === null
        ? Option.some(name.trim())
        : Option.none<string>();
    }),
    Effect.catchCause(() => Effect.succeed(Option.none<string>())),
  );

const make = (options: EnvironmentNameOptions) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const file = NodePath.join(config.dataDir, ENVIRONMENT_FILE);
    const fallback = yield* defaultEnvironmentName(options);
    const stored = yield* readStoredName(file);
    const current = yield* SubscriptionRef.make(Option.getOrElse(stored, () => fallback));
    const lock = Semaphore.makeUnsafe(1);

    const writeFailed = (message: string) =>
      new EnvironmentError({ reason: "write", message: `Could not save the name: ${message}` });

    const rename = (name: string | null) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          if (name === null) {
            yield* Effect.tryPromise({
              try: () => NodeFs.rm(file, { force: true }),
              catch: (cause) => writeFailed(cause instanceof Error ? cause.message : String(cause)),
            });
            yield* SubscriptionRef.set(current, fallback);
            return fallback;
          }
          const problem = environmentNameProblem(name);
          if (problem !== null)
            return yield* new EnvironmentError({ reason: "invalid", message: problem });
          const trimmed = name.trim();
          yield* writeAtomically(file, `${JSON.stringify({ name: trimmed })}\n`, writeFailed);
          yield* SubscriptionRef.set(current, trimmed);
          return trimmed;
        }),
      );

    return { current, rename };
  });

export class EnvironmentName extends Context.Service<
  EnvironmentName,
  Effect.Success<ReturnType<typeof make>>
>()("kinglet/environment/EnvironmentName") {
  static readonly layerWith = (options: EnvironmentNameOptions) =>
    Layer.effect(EnvironmentName, make(options));

  static readonly layer = EnvironmentName.layerWith({
    computerName: process.platform === "darwin" ? scutilComputerName : Effect.succeed(null),
    hostName: NodeOs.hostname,
    timeout: COMPUTER_NAME_TIMEOUT,
  });
}
