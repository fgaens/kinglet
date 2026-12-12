import { KingletRpcs } from "@kinglet/contracts";
import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { ServerConfig } from "../config/ServerConfig.ts";
import { isAllowedOrigin } from "./origin.ts";

export const RpcRoute = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const { protocol, httpEffect } = yield* RpcServer.makeProtocolWithHttpEffectWebsocket;
    yield* RpcServer.make(KingletRpcs).pipe(
      Effect.provideService(RpcServer.Protocol, protocol),
      Effect.forkScoped,
    );
    yield* router.add(
      "GET",
      "/ws",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!isAllowedOrigin(request.headers["origin"], request.headers["host"])) {
          return HttpServerResponse.text("Forbidden origin", { status: 403 });
        }
        return yield* httpEffect;
      }),
    );
  }),
).pipe(Layer.provide(RpcSerialization.layerJson));

export const StaticRoute = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return Option.match(config.webDistDir, {
      onNone: () =>
        HttpRouter.add(
          "GET",
          "/",
          HttpServerResponse.text("Kinglet server is running. Build apps/web to serve the client."),
        ),
      onSome: (root) => HttpStaticServer.layer({ root, spa: true }),
    });
  }),
);
