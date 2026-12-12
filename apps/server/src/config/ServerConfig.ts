import { Config, Context, Effect, Layer, Option } from "effect";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as NodeFs from "node:fs";
import { fileURLToPath } from "node:url";
import packageJson from "../../package.json" with { type: "json" };

export interface ServerConfigShape {
  readonly version: string;
  readonly homeDir: string;
  readonly dataDir: string;
  readonly databaseFile: string;
  readonly host: string;
  readonly port: number;
  readonly webDistDir: Option.Option<string>;
  readonly startedAt: Date;
}

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigShape>()(
  "kinglet/config/ServerConfig",
) {
  static readonly make = (input: {
    readonly kingletHome: Option.Option<string>;
    readonly host: string;
    readonly port: number;
    readonly webDistDir: Option.Option<string>;
    readonly startedAt: Date;
  }): ServerConfigShape => {
    const homeDir = Option.getOrElse(input.kingletHome, () =>
      NodePath.join(NodeOs.homedir(), ".kinglet"),
    );
    const dataDir = NodePath.join(homeDir, "userdata");
    return {
      version: packageJson.version,
      homeDir,
      dataDir,
      databaseFile: NodePath.join(dataDir, "kinglet.sqlite"),
      host: input.host,
      port: input.port,
      webDistDir: input.webDistDir,
      startedAt: input.startedAt,
    };
  };

  static readonly layer = Layer.effect(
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
      const config = ServerConfig.make({
        kingletHome,
        host,
        port,
        webDistDir,
        startedAt: new Date(),
      });
      yield* Effect.sync(() => NodeFs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 }));
      return config;
    }),
  );
}
