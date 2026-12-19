import { NodeHttpServer, NodeServices } from "@effect/platform-node";
import { Context, Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { createServer } from "node:http";
import { AgentLive } from "./agents/AgentLayer.ts";
import { McpRoute } from "./agents/mcp/McpRoute.ts";
import { ServerConfig, type ServerEnvironment } from "./config/ServerConfig.ts";
import { Environment } from "./environment/Environment.ts";
import { ShutdownSignal } from "./config/ShutdownSignal.ts";
import { AppKey } from "./http/AppKey.ts";
import { HostGuard, RpcRoute, SessionRoute, StaticRoute } from "./http/HttpApp.ts";
import { isLoopbackHost } from "./http/origin.ts";
import { MailLive } from "./mail/MailLayer.ts";
import { OAuthRoute } from "./oauth/OAuthRoute.ts";
import { MailDelivery } from "./notifications/MailDelivery.ts";
import { Notifier } from "./notifications/Notifier.ts";
import { SqlLive } from "./persistence/Sql.ts";
import { Devices } from "./remote/Devices.ts";
import { Pairing } from "./remote/Pairing.ts";
import { RemoteAccess } from "./remote/RemoteAccess.ts";
import { RemoteListener } from "./remote/RemoteListener.ts";
import { RemoteServe } from "./remote/RemoteRoutes.ts";
import { RpcHandlersLive } from "./rpc/handlers.ts";

const AppServices = RpcHandlersLive.pipe(
  Layer.provideMerge(Environment.layer),
  Layer.provideMerge(Pairing.layer),
  Layer.provideMerge(Devices.layer),
  Layer.provideMerge(RemoteAccess.layer),
  Layer.provideMerge(RemoteListener.layer),
  Layer.provideMerge(Notifier.layer),
  Layer.provideMerge(MailDelivery.layer),
  Layer.provideMerge(AgentLive),
  Layer.provideMerge(ShutdownSignal.layer),
  Layer.provideMerge(MailLive),
  Layer.provideMerge(SqlLive),
);

const Routes = Layer.mergeAll(HostGuard, RpcRoute, SessionRoute, McpRoute, OAuthRoute, StaticRoute);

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
        `KINGLET_HOST=${config.host} exposes Kinglet beyond this computer over plain HTTP. Anyone who can reach this address and sees the sign-in link can read and send mail.`,
      );
    }
  }),
);

const mainLayer = (environment: ServerEnvironment) =>
  Layer.mergeAll(HttpRouter.serve(Routes), RemoteServe).pipe(
    Layer.provideMerge(AppKey.layer),
    Layer.provide(AppServices),
    Layer.provideMerge(StartupLog),
    Layer.provide(HttpServerLive),
    Layer.provide(ServerConfig.layerWith(environment)),
    Layer.provide(NodeServices.layer),
  );

export const serve = (environment: ServerEnvironment, ready: (link: string) => void) =>
  Effect.scoped(
    Effect.gen(function* () {
      const services = yield* Layer.build(mainLayer(environment));
      ready(Context.get(services, AppKey).signInUrl);
      return yield* Effect.never;
    }),
  );
