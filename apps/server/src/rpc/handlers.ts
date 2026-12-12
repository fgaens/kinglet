import { NaiRpcs, type IsoDateTime } from "@nai/contracts";
import { Effect } from "effect";
import { ServerConfig } from "../config/ServerConfig.ts";

export const RpcHandlersLive = NaiRpcs.toLayer(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return NaiRpcs.of({
      "server.getInfo": () =>
        Effect.succeed({
          version: config.version,
          dataDir: config.homeDir,
          startedAt: config.startedAt.toISOString() as IsoDateTime,
        }),
    });
  }),
);
