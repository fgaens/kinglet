import { NodeHttpServer, NodeSocket } from "@effect/platform-node";
import { KingletRpcs } from "@kinglet/contracts";
import { it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { AppKey } from "../src/http/AppKey.ts";
import { HostGuard, RpcRoute, SessionRoute, StaticRoute } from "../src/http/HttpApp.ts";
import { OAuthRoute } from "../src/oauth/OAuthRoute.ts";
import { makeTempHome, makeTestApp, testEnvironment } from "./support/testApp.ts";

const root = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-web-"));
NodeFs.writeFileSync(NodePath.join(root, "index.html"), "<!doctype html><title>Kinglet</title>");

const TestServer = HttpRouter.serve(
  Layer.mergeAll(HostGuard, OAuthRoute, StaticRoute, RpcRoute, SessionRoute),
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
  (appKey) => new URLSearchParams(new URL(appKey.signInUrl).hash.slice(1)).get("key") ?? "",
);

it.layer(TestServer)("Sign-in key", (it) => {
  it.effect("refuses a websocket upgrade without the key", () =>
    Effect.gen(function* () {
      const response = yield* rawGet("/ws", { host: "localhost:4870" });
      expect(response.status).toBe(401);
    }),
  );

  it.effect("refuses a websocket upgrade with a wrong key", () =>
    Effect.gen(function* () {
      const response = yield* rawGet("/ws", {
        host: "localhost:4870",
        "sec-websocket-protocol": "kinglet, kinglet-key.guess",
      });
      expect(response.status).toBe(401);
    }),
  );

  it.effect("ignores a key sent as a cookie", () =>
    Effect.gen(function* () {
      const key = yield* signInKey;
      const response = yield* rawGet("/ws", {
        host: "localhost:4870",
        cookie: `kinglet_key_0=${key}; kinglet-key=${key}`,
      });
      expect(response.status).toBe(401);
    }),
  );

  it.effect("refuses a device cookie as signed out", () =>
    Effect.gen(function* () {
      const cookie = "__Host-kinglet-device=bm90LWEtcmVhbC1zZXNzaW9uLXNlY3JldC1mb3ItdGVzdHM";
      const socket = yield* rawGet("/ws", { host: "localhost:4870", cookie });
      const session = yield* rawGet("/api/session", { host: "localhost:4870", cookie });
      expect([socket.status, session.status]).toEqual([401, 401]);
    }),
  );

  it.effect("does not answer the remote routes", () =>
    Effect.gen(function* () {
      for (const path of ["/api/remote/probe", "/api/device"]) {
        const response = yield* rawGet(path, { host: "localhost:4870" });
        expect(response.status).toBe(404);
      }
    }),
  );

  it.effect("reports whether a key is valid", () =>
    Effect.gen(function* () {
      const key = yield* signInKey;
      const missing = yield* rawGet("/api/session", { host: "localhost:4870" });
      expect(missing.status).toBe(401);
      const wrong = yield* rawGet("/api/session", {
        host: "localhost:4870",
        authorization: "Bearer guess",
      });
      expect(wrong.status).toBe(401);
      const valid = yield* rawGet("/api/session", {
        host: "localhost:4870",
        authorization: `Bearer ${key}`,
      });
      expect(valid.status).toBe(204);
    }),
  );

  it.effect("serves the client for the sign-in link without setting a cookie", () =>
    Effect.gen(function* () {
      const response = yield* rawGet("/sign-in", { host: "localhost:4870", accept: "text/html" });
      expect(response.status).toBe(200);
      expect(response.body).toContain("<title>Kinglet</title>");
      expect(response.headers["set-cookie"]).toBeUndefined();
    }),
  );

  it.effect("keeps the key after # in the link", () =>
    Effect.gen(function* () {
      const appKey = yield* AppKey;
      expect(appKey.signInUrl).toMatch(/^http:\/\/127\.0\.0\.1:0\/sign-in#key=[A-Za-z0-9_-]{43}$/);
    }),
  );
});

const serverAt = (home: string, instance: string) =>
  HttpRouter.serve(Layer.mergeAll(HostGuard, RpcRoute, SessionRoute)).pipe(
    Layer.provideMerge(AppKey.layer),
    Layer.provide(makeTestApp({ home, environment: { ...testEnvironment, instance } })),
    Layer.provideMerge(NodeHttpServer.layerTest),
  );

it.live("replaces the sign-in key of a copied profile before serving", () =>
  Effect.gen(function* () {
    const home = makeTempHome();
    const copy = makeTempHome();
    const original = "6a0e3c1f-2b4d-4e8a-9c7b-5d1f3a2e4b60";
    const copied = "c8f1a4e2-7d3b-4a6c-8e5f-1b9d2c7a3e04";
    const oldKey = yield* signInKey.pipe(Effect.provide(serverAt(home, original)));
    NodeFs.cpSync(home, copy, { recursive: true });
    const probe = (key: string) =>
      Effect.all([
        rawGet("/ws", {
          host: "localhost:4870",
          "sec-websocket-protocol": `kinglet, kinglet-key.${key}`,
        }),
        rawGet("/api/session", { host: "localhost:4870", authorization: `Bearer ${key}` }),
      ]).pipe(Effect.map(([socket, session]) => [socket.status, session.status]));
    const onCopy = yield* Effect.gen(function* () {
      const oldOnCopy = yield* probe(oldKey);
      const newKey = yield* signInKey;
      return { newKey, oldOnCopy, newOnCopy: (yield* probe(newKey))[1] };
    }).pipe(Effect.provide(serverAt(copy, copied)));
    expect(onCopy.oldOnCopy).toEqual([401, 401]);
    expect(onCopy.newKey).not.toBe(oldKey);
    expect(onCopy.newOnCopy).toBe(204);
    const onOriginal = yield* Effect.gen(function* () {
      return { key: yield* signInKey, status: (yield* probe(oldKey))[1] };
    }).pipe(Effect.provide(serverAt(home, original)));
    expect(onOriginal).toEqual({ key: oldKey, status: 204 });
  }),
);

it.layer(TestServer)("RPC over WebSocket", (it) => {
  it.effect("answers server.getInfo on /ws", () =>
    Effect.gen(function* () {
      const url = yield* HttpServer.addressFormattedWith((address) =>
        Effect.succeed(`${address.replace(/^http/, "ws")}/ws`),
      );
      const key = yield* signInKey;
      const info = yield* Effect.gen(function* () {
        const client = yield* RpcClient.make(KingletRpcs);
        return yield* client["server.getInfo"]();
      }).pipe(
        Effect.scoped,
        Effect.provide(
          RpcClient.layerProtocolSocket().pipe(
            Layer.provide(
              NodeSocket.layerWebSocket(url, { protocols: ["kinglet", `kinglet-key.${key}`] }),
            ),
            Layer.provide(RpcSerialization.layerJson),
          ),
        ),
      );
      expect(info.dataDir).toBe(root);
    }),
  );

  it.effect("serves the environment RPCs only with the sign-in key", () =>
    Effect.gen(function* () {
      const url = yield* HttpServer.addressFormattedWith((address) =>
        Effect.succeed(`${address.replace(/^http/, "ws")}/ws`),
      );
      const key = yield* signInKey;
      const over = (protocols: ReadonlyArray<string>) =>
        RpcClient.layerProtocolSocket().pipe(
          Layer.provide(NodeSocket.layerWebSocket(url, { protocols: [...protocols] })),
          Layer.provide(RpcSerialization.layerJson),
        );
      const calls = Effect.gen(function* () {
        const client = yield* RpcClient.make(KingletRpcs);
        const environment = yield* client["environment.get"]();
        const first = yield* client["environment.events"]().pipe(Stream.take(1), Stream.runCollect);
        const renamed = yield* client["environment.rename"]({ name: "Home Mac" });
        return { environment, first, renamed };
      });
      const attempts = [
        Effect.asVoid(
          Effect.flatMap(RpcClient.make(KingletRpcs), (client) => client["environment.get"]()),
        ),
        Effect.asVoid(
          Effect.flatMap(RpcClient.make(KingletRpcs), (client) =>
            client["environment.events"]().pipe(Stream.take(1), Stream.runCollect),
          ),
        ),
        Effect.asVoid(
          Effect.flatMap(RpcClient.make(KingletRpcs), (client) =>
            client["environment.rename"]({ name: "Guess" }),
          ),
        ),
      ];
      for (const protocols of [["kinglet"], ["kinglet", "kinglet-key.guess"]]) {
        for (const attempt of attempts) {
          const refused = yield* attempt.pipe(
            Effect.timeout("1 second"),
            Effect.scoped,
            Effect.provide(over(protocols)),
            Effect.exit,
          );
          expect(refused._tag).toBe("Failure");
        }
      }
      const allowed = yield* calls.pipe(
        Effect.scoped,
        Effect.provide(over(["kinglet", `kinglet-key.${key}`])),
      );
      expect(allowed.environment.description.id).toBe(testEnvironment.id);
      expect(allowed.first).toHaveLength(1);
      expect(allowed.renamed.name).toBe("Home Mac");
    }),
  );
});
