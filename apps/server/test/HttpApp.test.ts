import { NodeHttpServer, NodeSocket } from "@effect/platform-node";
import { KingletRpcs } from "@kinglet/contracts";
import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { RpcRoute, StaticRoute } from "../src/http/HttpApp.ts";
import { OAuthRoute } from "../src/oauth/OAuthRoute.ts";
import { makeTestApp } from "./support/testApp.ts";

const root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-web-"));
NodeFs.writeFileSync(NodePath.join(root, "index.html"), "<!doctype html><title>Kinglet</title>");

const TestServer = HttpRouter.serve(Layer.mergeAll(OAuthRoute, StaticRoute, RpcRoute)).pipe(
  Layer.provide(makeTestApp({ home: root, webDistDir: root })),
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
      expect(yield* response.text).toContain("<title>Kinglet</title>");
    }),
  );

  it.effect("answers the OAuth callback instead of the client app", () =>
    Effect.gen(function* () {
      const response = yield* HttpClient.execute(
        HttpClientRequest.get("/oauth/callback?state=forged&code=code-1").pipe(
          HttpClientRequest.setHeader("accept", "text/html"),
        ),
      );
      expect(response.status).toBe(400);
      expect(response.headers["content-type"]).toContain("text/html");
      expect(yield* response.text).toContain("Sign-in link not recognized");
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
        const client = yield* RpcClient.make(KingletRpcs);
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
