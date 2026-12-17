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
import { AppKey } from "../src/http/AppKey.ts";
import { HostGuard, RpcRoute, SignInRoute, StaticRoute } from "../src/http/HttpApp.ts";
import { OAuthRoute } from "../src/oauth/OAuthRoute.ts";
import { makeTestApp } from "./support/testApp.ts";

const root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-web-"));
NodeFs.writeFileSync(NodePath.join(root, "index.html"), "<!doctype html><title>Kinglet</title>");

const TestServer = HttpRouter.serve(
  Layer.mergeAll(HostGuard, OAuthRoute, StaticRoute, RpcRoute, SignInRoute),
).pipe(
  Layer.provideMerge(AppKey.layer),
  Layer.provide(makeTestApp({ home: root, webDistDir: root })),
  Layer.provideMerge(NodeHttpServer.layerTest),
);

const rawGet = (path: string, headers: Record<string, string>) =>
  HttpServer.addressFormattedWith((address) =>
    Effect.promise(
      () =>
        new Promise<{
          readonly status: number;
          readonly body: string;
          readonly headers: NodeHttp.IncomingHttpHeaders;
        }>((resolve, reject) => {
          const request = NodeHttp.request(
            `${address}${path}`,
            { headers, setHost: false },
            (response) => {
              let body = "";
              response.setEncoding("utf8");
              response.on("data", (chunk: string) => (body += chunk));
              response.on("end", () =>
                resolve({ status: response.statusCode ?? 0, body, headers: response.headers }),
              );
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

const signInKey = Effect.map(
  AppKey,
  (appKey) => new URL(appKey.signInUrl).searchParams.get("key") ?? "",
);

const keyCookie = Effect.map(signInKey, (key) => `kinglet_key_0=${key}`);

it.layer(TestServer)("Sign-in key", (it) => {
  it.effect("refuses a websocket upgrade without the key cookie", () =>
    Effect.gen(function* () {
      const response = yield* rawGet("/ws", { host: "localhost:4870" });
      expect(response.status).toBe(401);
    }),
  );

  it.effect("refuses a websocket upgrade with a wrong key cookie", () =>
    Effect.gen(function* () {
      const response = yield* rawGet("/ws", {
        host: "localhost:4870",
        cookie: "kinglet_key_0=guess",
      });
      expect(response.status).toBe(401);
    }),
  );

  it.effect("sets the key cookie and redirects for the printed link", () =>
    Effect.gen(function* () {
      const key = yield* signInKey;
      const response = yield* rawGet(`/sign-in?key=${key}`, { host: "localhost:4870" });
      expect(response.status).toBe(303);
      expect(response.headers.location).toBe("/");
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      const cookie = response.headers["set-cookie"]?.[0] ?? "";
      expect(cookie.startsWith(`kinglet_key_0=${key};`)).toBe(true);
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("SameSite=Strict");
      expect(cookie).toContain("Path=/");
    }),
  );

  it.effect("shows where to find the link without a key or with a wrong one", () =>
    Effect.gen(function* () {
      const missing = yield* rawGet("/sign-in", { host: "localhost:4870" });
      expect(missing.status).toBe(401);
      expect(missing.body).toContain("Open the sign-in link Kinglet printed");
      expect(missing.headers["set-cookie"]).toBeUndefined();
      const wrong = yield* rawGet("/sign-in?key=guess", { host: "localhost:4870" });
      expect(wrong.status).toBe(403);
      expect(wrong.body).toContain("Sign-in link not valid");
      expect(wrong.headers["set-cookie"]).toBeUndefined();
    }),
  );

  it.effect("reports whether the browser is signed in", () =>
    Effect.gen(function* () {
      const cookie = yield* keyCookie;
      const signedOut = yield* rawGet("/api/session", { host: "localhost:4870" });
      expect(signedOut.status).toBe(401);
      const signedIn = yield* rawGet("/api/session", {
        host: "localhost:4870",
        cookie: `theme=dark; ${cookie}`,
      });
      expect(signedIn.status).toBe(204);
    }),
  );

  it.effect("puts the configured host and port in the link", () =>
    Effect.gen(function* () {
      const appKey = yield* AppKey;
      expect(appKey.signInUrl).toMatch(/^http:\/\/127\.0\.0\.1:0\/sign-in\?key=[A-Za-z0-9_-]{43}$/);
    }),
  );
});

it.layer(TestServer)("RPC over WebSocket", (it) => {
  it.effect("answers server.getInfo on /ws", () =>
    Effect.gen(function* () {
      const url = yield* HttpServer.addressFormattedWith((address) =>
        Effect.succeed(`${address.replace(/^http/, "ws")}/ws`),
      );
      const cookie = yield* keyCookie;
      const info = yield* Effect.gen(function* () {
        const client = yield* RpcClient.make(KingletRpcs);
        return yield* client["server.getInfo"]();
      }).pipe(
        Effect.scoped,
        Effect.provide(
          RpcClient.layerProtocolSocket().pipe(
            Layer.provide(NodeSocket.layerWebSocket(url, { headers: { cookie } })),
            Layer.provide(RpcSerialization.layerJson),
          ),
        ),
      );
      expect(info.dataDir).toBe(root);
    }),
  );
});
