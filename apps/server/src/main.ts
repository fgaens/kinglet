import { NodeHttpServer, NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { createServer } from "node:http";
import { AgentLive } from "./agents/AgentLayer.ts";
import { McpRoute } from "./agents/mcp/McpRoute.ts";
import { ServerConfig } from "./config/ServerConfig.ts";
import { HostGuard, RpcRoute, StaticRoute } from "./http/HttpApp.ts";
import { isLoopbackHost } from "./http/origin.ts";
import { MailLive } from "./mail/MailLayer.ts";
import { OAuthRoute } from "./oauth/OAuthRoute.ts";
import { Notifier } from "./notifications/Notifier.ts";
import { SqlLive } from "./persistence/Sql.ts";
import { RpcHandlersLive } from "./rpc/handlers.ts";

const AppServices = RpcHandlersLive.pipe(
  Layer.provideMerge(Notifier.layer),
  Layer.provideMerge(AgentLive),
  Layer.provideMerge(MailLive),
  Layer.provideMerge(SqlLive),
);

const Routes = Layer.mergeAll(HostGuard, RpcRoute, McpRoute, OAuthRoute, StaticRoute).pipe(
  Layer.provide(AppServices),
);

const HttpServerLive = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return NodeHttpServer.layer(createServer, { host: config.host, port: config.port });
  }),
);

const StartupLog = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    yield* Effect.log(
      `Kinglet ${config.version} listening on http://${config.host}:${config.port}`,
    );
    if (!isLoopbackHost(config.host)) {
      yield* Effect.logWarning(
        `KINGLET_HOST=${config.host} exposes Kinglet beyond this computer. Its mail and agent API has no sign-in; anyone who can reach this address can read and send mail.`,
      );
    }
  }),
);

export const MainLayer = HttpRouter.serve(Routes).pipe(
  Layer.provideMerge(StartupLog),
  Layer.provide(HttpServerLive),
  Layer.provide(ServerConfig.layer),
  Layer.provide(NodeServices.layer),
);
