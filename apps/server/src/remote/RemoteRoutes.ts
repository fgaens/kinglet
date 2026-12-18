import { REMOTE_PROBE_PATH } from "@kinglet/contracts";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http";
import { StaticRoute } from "../http/HttpApp.ts";
import { RemoteAccess } from "./RemoteAccess.ts";
import { RemoteListener } from "./RemoteListener.ts";
import { remoteRefusal, remoteSecurityHeaders } from "./remoteGuard.ts";

const DEVICE_PATH = "/api/device";
const REMOTE_SOCKET_PATH = "/ws";

const ABSENT_PATHS: ReadonlyArray<HttpRouter.PathInput> = [
  "/api",
  "/api/*",
  "/mcp",
  "/mcp/*",
  "/oauth/*",
  "/sign-in",
  "/sign-in/*",
];

const noStore = { "cache-control": "no-store" };

const refusalText = {
  funnel: "Kinglet does not accept requests from Tailscale Funnel",
  host: "Forbidden host",
  origin: "Forbidden origin",
} as const;

const isRouteNotFound = (error: unknown) =>
  HttpServerError.isHttpServerError(error) && error.reason._tag === "RouteNotFound";

export const RemoteGuard = HttpRouter.middleware(
  Effect.gen(function* () {
    const remote = yield* RemoteAccess;
    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const route = yield* remote.serving;
        if (route === null) {
          return HttpServerResponse.text("Remote access is off", {
            status: 503,
            headers: { ...noStore, ...remoteSecurityHeaders(null) },
          });
        }
        const refusal = remoteRefusal(route, request.method, request.headers);
        if (refusal === "funnel") yield* remote.noteFunnel;
        const response =
          refusal === null
            ? yield* httpEffect.pipe(
                Effect.catchIf(isRouteNotFound, () =>
                  Effect.succeed(HttpServerResponse.text("Not found", { status: 404 })),
                ),
              )
            : HttpServerResponse.text(refusalText[refusal], { status: 403, headers: noStore });
        const path = new URL(request.url, route.origin).pathname;
        const api = path.startsWith("/api/") || path === REMOTE_SOCKET_PATH;
        return HttpServerResponse.setHeaders(response, {
          ...remoteSecurityHeaders(route),
          ...(api ? noStore : {}),
        });
      });
  }),
  { global: true },
);

const ProbeRoute = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const remote = yield* RemoteAccess;
    yield* router.add("GET", REMOTE_PROBE_PATH, HttpServerResponse.text(remote.probeToken));
  }),
);

const SessionlessRoutes = HttpRouter.use((router) =>
  Effect.all([
    router.add(
      "GET",
      DEVICE_PATH,
      HttpServerResponse.text("Link this device first", { status: 401 }),
    ),
    router.add(
      "GET",
      REMOTE_SOCKET_PATH,
      HttpServerResponse.text("Link this device first", { status: 401 }),
    ),
  ]),
);

const AbsentRoutes = HttpRouter.use((router) =>
  Effect.forEach(ABSENT_PATHS, (path) =>
    router.add("*", path, HttpServerResponse.text("Not found", { status: 404 })),
  ),
);

export const RemoteRoutes = Layer.mergeAll(
  RemoteGuard,
  ProbeRoute,
  SessionlessRoutes,
  AbsentRoutes,
  StaticRoute,
);

export const RemoteServe = Layer.effectDiscard(
  Effect.gen(function* () {
    const listener = yield* RemoteListener;
    const handler = yield* HttpRouter.toHttpEffect(RemoteRoutes);
    yield* listener.install(handler);
  }),
);
