import { NodeHttpServer, NodeWS } from "@effect/platform-node";
import type { PairingTicket, PairingWindow } from "@kinglet/contracts";
import { Deferred, type Duration, Effect, Fiber, Layer, Queue, Schedule, Stream } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { RpcClient, RpcSerialization } from "effect/rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type * as Rpc from "effect/rpc/Rpc";
import { Socket } from "effect/socket";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import type { ServerEnvironment } from "../../src/config/ServerConfig.ts";
import type { AgentProviderAdapter } from "../../src/agents/AgentProvider.ts";
import { AppKey } from "../../src/http/AppKey.ts";
import { DEVICE_COOKIE } from "../../src/remote/Devices.ts";
import { PAIRING_COOKIE } from "../../src/remote/Pairing.ts";
import { HostGuard, RpcRoute, SessionRoute } from "../../src/http/HttpApp.ts";
import { RemoteAccess } from "../../src/remote/RemoteAccess.ts";
import { RemoteServe } from "../../src/remote/RemoteRoutes.ts";
import type { FakeMailServer } from "./FakeMailServer.ts";
import type { Client } from "./mailClient.ts";
import { EXTERNAL_HOST, EXTERNAL_URL, freePort, rawRequest, type RawResponse } from "./remote.ts";
import { makeTempHome, makeTestApp } from "./testApp.ts";

export const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";

const webRoot = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-pairing-web-"));
NodeFs.writeFileSync(NodePath.join(webRoot, "index.html"), "<!doctype html><title>Kinglet</title>");

const RemoteOn = Layer.effectDiscard(
  Effect.gen(function* () {
    const remote = yield* RemoteAccess;
    if ((yield* remote.get).setting !== null) return;
    yield* remote.turnOn({ url: EXTERNAL_URL, port: yield* freePort });
  }),
);

export interface PairingAppOptions {
  readonly home?: string;
  readonly environment?: ServerEnvironment;
  readonly remote?: boolean;
  readonly agents?: ReadonlyArray<AgentProviderAdapter>;
  readonly fake?: FakeMailServer;
  readonly webDistDir?: string;
  readonly previousSecretGrace?: Duration.Input;
}

export const pairingApp = (options: PairingAppOptions = {}) =>
  (options.remote === false ? Layer.empty : RemoteOn).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        RemoteServe,
        HttpRouter.serve(Layer.mergeAll(HostGuard, RpcRoute, SessionRoute)),
      ),
    ),
    Layer.provideMerge(AppKey.layer),
    Layer.provideMerge(
      makeTestApp({
        home: options.home ?? makeTempHome(),
        webDistDir: options.webDistDir ?? webRoot,
        ...(options.agents === undefined ? {} : { agents: options.agents }),
        ...(options.environment === undefined ? {} : { environment: options.environment }),
        ...(options.fake === undefined ? {} : { fake: options.fake }),
        ...(options.previousSecretGrace === undefined
          ? {}
          : { previousSecretGrace: options.previousSecretGrace }),
      }),
    ),
    Layer.provideMerge(NodeHttpServer.layerTest),
  );

export const remotePort = Effect.map(
  Effect.flatMap(RemoteAccess, (remote) => remote.get),
  (state) => state.setting?.port ?? 0,
);

export const remoteGet = (path: string, headers: Record<string, string> = {}) =>
  Effect.flatMap(remotePort, (port) =>
    rawRequest(port, path, { headers: { host: EXTERNAL_HOST, ...headers } }),
  );

export const remotePost = (
  path: string,
  body: unknown = undefined,
  headers: Record<string, string> = {},
) =>
  Effect.flatMap(remotePort, (port) =>
    rawRequest(port, path, {
      method: "POST",
      headers: Object.fromEntries(
        Object.entries({
          host: EXTERNAL_HOST,
          origin: EXTERNAL_URL,
          "content-type": "application/json",
          ...headers,
        }).filter(([, value]) => value !== ""),
      ),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );

export const adminGet = (path: string, headers: Record<string, string> = {}) =>
  HttpServer.addressFormattedWith((address) =>
    rawRequest(Number(new URL(address).port), path, {
      headers: { host: "localhost", ...headers },
    }),
  );

export const setCookies = (response: RawResponse) => response.headers["set-cookie"] ?? [];

export const cookieValue = (response: RawResponse, name: string) => {
  const line = setCookies(response).find((cookie) => cookie.startsWith(`${name}=`));
  return line?.slice(name.length + 1).split(";")[0];
};

export const cookieLine = (response: RawResponse, name: string) =>
  setCookies(response).find((cookie) => cookie.startsWith(`${name}=`));

export const json = <A>(response: RawResponse) => JSON.parse(response.body) as A;

export const openPairing = (client: Client) =>
  Effect.gen(function* () {
    const states = yield* Queue.unbounded<PairingWindow>();
    const fiber = yield* client["devices.openPairing"]().pipe(
      Stream.runForEach((state) => Queue.offer(states, state)),
      Effect.forkChild,
    );
    const first = yield* Queue.take(states);
    return {
      first,
      next: Queue.take(states),
      poll: Queue.poll(states),
      close: Fiber.interrupt(fiber),
      fiber,
    };
  });

export const pairDevice = (
  client: Client,
  name: string,
  options: { readonly assistant?: boolean; readonly headers?: Record<string, string> } = {},
) =>
  Effect.gen(function* () {
    const headers = options.headers ?? {};
    const window = yield* openPairing(client);
    const request = yield* remotePost("/api/pair", { name }, { "user-agent": SAFARI, ...headers });
    const match = yield* client["devices.match"]({ code: json<PairingTicket>(request).code });
    const device = yield* client["devices.approve"]({
      requestId: match.requestId,
      assistant: options.assistant ?? false,
    });
    const collected = yield* remotePost("/api/pair/collect", undefined, {
      cookie: `${PAIRING_COOKIE}=${cookieValue(request, PAIRING_COOKIE)}`,
      ...headers,
    });
    yield* window.close;
    const secret = cookieValue(collected, DEVICE_COOKIE) ?? "";
    return { device, secret, cookie: `${DEVICE_COOKIE}=${secret}` };
  });

export const connectDevice = <R extends Rpc.Any>(
  group: RpcGroup.RpcGroup<R>,
  headers: Record<string, string>,
) =>
  Effect.gen(function* () {
    const port = yield* remotePort;
    const connected = yield* Deferred.make<void>();
    const disconnected = yield* Deferred.make<void>();
    const socket = yield* Socket.makeWebSocket(`ws://127.0.0.1:${port}/ws`, {
      protocols: ["kinglet"],
      headers: { host: EXTERNAL_HOST, origin: EXTERNAL_URL, ...headers },
    }).pipe(Effect.provide(NodeWS.layerWebSocketConstructor));
    const protocol = yield* RpcClient.makeProtocolSocket({
      retryPolicy: Schedule.spaced("50 millis"),
    }).pipe(
      Effect.provideService(Socket.Socket, socket),
      Effect.provideService(RpcClient.ConnectionHooks, {
        onConnect: Deferred.succeed(connected, undefined),
        onDisconnect: Deferred.succeed(disconnected, undefined),
      }),
      Effect.provide(RpcSerialization.layerJson),
    );
    const client = yield* RpcClient.make(group).pipe(
      Effect.provideService(RpcClient.Protocol, protocol),
    );
    return { client, connected, disconnected };
  });
