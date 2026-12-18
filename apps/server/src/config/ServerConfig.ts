import type { RunMode } from "@kinglet/contracts";
import { Config, Context, Effect, Layer, Option, Redacted } from "effect";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as NodeFs from "node:fs";
import { fileURLToPath } from "node:url";
import packageJson from "../../package.json" with { type: "json" };

export interface OAuthEnv {
  readonly googleClientId: Option.Option<string>;
  readonly googleClientSecret: Option.Option<Redacted.Redacted<string>>;
  readonly microsoftClientId: Option.Option<string>;
}

export const noOAuthEnv: OAuthEnv = {
  googleClientId: Option.none(),
  googleClientSecret: Option.none(),
  microsoftClientId: Option.none(),
};

export interface ServerEnvironment {
  readonly id: string;
  readonly runMode: RunMode;
  readonly instance: string | null;
}

export interface ServerConfigShape {
  readonly version: string;
  readonly environment: ServerEnvironment;
  readonly homeDir: string;
  readonly dataDir: string;
  readonly databaseFile: string;
  readonly host: string;
  readonly port: number;
  readonly webDistDir: Option.Option<string>;
  readonly startedAt: Date;
  readonly oauth: OAuthEnv;
}

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigShape>()(
  "kinglet/config/ServerConfig",
) {
  static readonly make = (input: {
    readonly environment: ServerEnvironment;
    readonly kingletHome: Option.Option<string>;
    readonly host: string;
    readonly port: number;
    readonly webDistDir: Option.Option<string>;
    readonly startedAt: Date;
    readonly oauth?: OAuthEnv;
  }): ServerConfigShape => {
    const homeDir = Option.getOrElse(input.kingletHome, () =>
      NodePath.join(NodeOs.homedir(), ".kinglet"),
    );
    const dataDir = NodePath.join(homeDir, "userdata");
    return {
      version: packageJson.version,
      environment: input.environment,
      homeDir,
      dataDir,
      databaseFile: NodePath.join(dataDir, "kinglet.sqlite"),
      host: input.host,
      port: input.port,
      webDistDir: input.webDistDir,
      startedAt: input.startedAt,
      oauth: input.oauth ?? noOAuthEnv,
    };
  };

  static readonly layerWith = (environment: ServerEnvironment) =>
    Layer.effect(
      ServerConfig,
      Effect.gen(function* () {
        const kingletHome = yield* Config.option(Config.String("KINGLET_HOME"));
        const host = yield* Config.String("KINGLET_HOST").pipe(Config.withDefault("127.0.0.1"));
        const port = yield* Config.Port("KINGLET_PORT").pipe(Config.withDefault(4870));
        const explicitWebDir = yield* Config.option(Config.String("KINGLET_WEB_DIST"));
        const webDistDir = Option.orElse(explicitWebDir, () => {
          const bundled = fileURLToPath(new URL("../../../web/dist", import.meta.url));
          return NodeFs.existsSync(NodePath.join(bundled, "index.html"))
            ? Option.some(bundled)
            : Option.none();
        });
        const nonEmpty = Option.filter((value: string) => value.trim() !== "");
        const oauth: OAuthEnv = {
          googleClientId: nonEmpty(yield* Config.option(Config.String("KINGLET_GOOGLE_CLIENT_ID"))),
          googleClientSecret: Option.filter(
            yield* Config.option(Config.Redacted("KINGLET_GOOGLE_CLIENT_SECRET")),
            (value) => Redacted.value(value).trim() !== "",
          ),
          microsoftClientId: nonEmpty(
            yield* Config.option(Config.String("KINGLET_MICROSOFT_CLIENT_ID")),
          ),
        };
        const config = ServerConfig.make({
          environment,
          kingletHome,
          oauth,
          host,
          port,
          webDistDir,
          startedAt: new Date(),
        });
        yield* Effect.sync(() => {
          NodeFs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
          NodeFs.chmodSync(config.homeDir, 0o700);
          NodeFs.chmodSync(config.dataDir, 0o700);
        });
        return config;
      }),
    );
}
