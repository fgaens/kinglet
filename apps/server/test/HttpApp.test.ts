import { NodeHttpServer, NodeSocket } from "@effect/platform-node";
import { NaiRpcs } from "@nai/contracts";
import { it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { ServerConfig } from "../src/config/ServerConfig.ts";
import { RpcRoute, StaticRoute } from "../src/http/HttpApp.ts";
import { RpcHandlersLive } from "../src/rpc/handlers.ts";

const root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "nai-web-"));
NodeFs.writeFileSync(NodePath.join(root, "index.html"), "<!doctype html><title>nai</title>");

const config = Layer.succeed(
  ServerConfig,
  ServerConfig.make({
    naiHome: Option.some(root),
    host: "127.0.0.1",
    port: 0,
    webDistDir: Option.some(root),
    startedAt: new Date(),
  }),
);

const TestServer = HttpRouter.serve(Layer.mergeAll(StaticRoute, RpcRoute)).pipe(
  Layer.provide(RpcHandlersLive),
  Layer.provide(config),
  Layer.provideMerge(NodeHttpServer.layerTest),
);

it.layer(TestServer)("HttpApp", (it) => {
  it.effect("serves index.html for client routes", () =>
    Effect.gen(function* () {
      const response = yield* HttpClient.execute(
        HttpClientRequest.get("/inbox/some-id").pipe(
          HttpClientRequest.setHeader("accept", "text/html"),
        ),
      );
      expect(response.status).toBe(200);
      expect(yield* response.text).toContain("<title>nai</title>");
    }),
  );

  it.effect("refuses websocket upgrades from foreign origins", () =>
    Effect.gen(function* () {
      const response = yield* HttpClient.execute(
        HttpClientRequest.get("/ws").pipe(
          HttpClientRequest.setHeader("origin", "https://evil.example"),
        ),
      );
      expect(response.status).toBe(403);
    }),
  );
});

it.layer(TestServer)("RPC over WebSocket", (it) => {
  it.effect("answers server.getInfo on /ws", () =>
    Effect.gen(function* () {
      const url = yield* HttpServer.addressFormattedWith((address) =>
        Effect.succeed(`${address.replace(/^http/, "ws")}/ws`),
      );
      const info = yield* Effect.gen(function* () {
        const client = yield* RpcClient.make(NaiRpcs);
        return yield* client["server.getInfo"]();
      }).pipe(
        Effect.scoped,
        Effect.provide(
          RpcClient.layerProtocolSocket().pipe(
            Layer.provide(NodeSocket.layerWebSocket(url)),
            Layer.provide(RpcSerialization.layerJson),
          ),
        ),
      );
      expect(info.dataDir).toBe(root);
    }),
  );
});
