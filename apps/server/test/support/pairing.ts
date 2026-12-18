import { NodeHttpServer } from "@effect/platform-node";
import type { PairingWindow } from "@kinglet/contracts";
import { Effect, Fiber, Layer, Queue, Stream } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import type { ServerEnvironment } from "../../src/config/ServerConfig.ts";
import { AppKey } from "../../src/http/AppKey.ts";
import { HostGuard, RpcRoute, SessionRoute } from "../../src/http/HttpApp.ts";
import { RemoteAccess } from "../../src/remote/RemoteAccess.ts";
import { RemoteServe } from "../../src/remote/RemoteRoutes.ts";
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
        webDistDir: webRoot,
        ...(options.environment === undefined ? {} : { environment: options.environment }),
      }),
    ),
    Layer.provideMerge(NodeHttpServer.layerTest),
  );

const remotePort = Effect.map(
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
