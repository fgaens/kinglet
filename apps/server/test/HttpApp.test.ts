import { NodeHttpServer, NodeSocket } from "@effect/platform-node";
import { KingletRpcs } from "@kinglet/contracts";
import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { HostGuard, RpcRoute, StaticRoute } from "../src/http/HttpApp.ts";
import { OAuthRoute } from "../src/oauth/OAuthRoute.ts";
import { makeTestApp } from "./support/testApp.ts";

const root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-web-"));
NodeFs.writeFileSync(NodePath.join(root, "index.html"), "<!doctype html><title>Kinglet</title>");

const TestServer = HttpRouter.serve(
  Layer.mergeAll(HostGuard, OAuthRoute, StaticRoute, RpcRoute),
).pipe(
  Layer.provide(makeTestApp({ home: root, webDistDir: root })),
  Layer.provideMerge(NodeHttpServer.layerTest),
);

const rawGet = (path: string, headers: Record<string, string>) =>
  HttpServer.addressFormattedWith((address) =>
    Effect.promise(
      () =>
        new Promise<{ readonly status: number; readonly body: string }>((resolve, reject) => {
          const request = NodeHttp.request(
            `${address}${path}`,
            { headers, setHost: false },
            (response) => {
              let body = "";
              response.setEncoding("utf8");
              response.on("data", (chunk: string) => (body += chunk));
              response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
            },
          );
          request.on("error", reject);
          request.end();
        }),
    ),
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

  it.effect("refuses websocket upgrades whose host and origin are a rebound foreign name", () =>
    Effect.gen(function* () {
      const response = yield* rawGet("/ws", {
        host: "evil.example:4870",
        origin: "http://evil.example:4870",
      });
      expect(response.status).toBe(403);
      expect(response.body).toBe("Forbidden host");
    }),
  );

  it.effect("refuses every route for a foreign host name", () =>
    Effect.gen(function* () {
      const response = yield* rawGet("/", { host: "evil.example:4870", accept: "text/html" });
      expect(response.status).toBe(403);
      expect(response.body).not.toContain("<title>Kinglet</title>");
    }),
  );

  it.effect("serves the client when the host is a loopback name", () =>
    Effect.gen(function* () {
      const response = yield* rawGet("/", { host: "localhost:4870", accept: "text/html" });
      expect(response.status).toBe(200);
      expect(response.body).toContain("<title>Kinglet</title>");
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
