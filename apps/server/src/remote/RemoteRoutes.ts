import {
  DEVICE_PATH,
  DEVICE_RENEW_PATH,
  DEVICE_SIGN_OUT_PATH,
  deviceNameProblem,
  PAIRING_COLLECT_PATH,
  PAIRING_PATH,
  PairingRequestInput,
  REMOTE_PROBE_PATH,
  type Device,
  type DeviceSession,
  type PairingProblem,
} from "@kinglet/contracts";
import { Effect, Layer, Option, Result, Schema, SubscriptionRef } from "effect";
import { HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../config/ServerConfig.ts";
import { EnvironmentName } from "../environment/EnvironmentName.ts";
import { DEVICE_COOKIE, DEVICE_COOKIE_MAX_AGE_SECONDS, Devices } from "./Devices.ts";
import { Pairing, PAIRING_COOKIE, type PairingRefused } from "./Pairing.ts";
import { RemoteAccess } from "./RemoteAccess.ts";
import { RemoteListener } from "./RemoteListener.ts";
import { remoteRefusal, remoteSecurityHeaders } from "./remoteGuard.ts";
import { readBuild, RemoteStaticRoute } from "./RemoteStatic.ts";
import { linkFirst, LOGIN_HEADER, REMOTE_SOCKET_PATH, RemoteRpcRoute } from "./RemoteRpc.ts";

const PAIRING_COOKIE_GRACE_SECONDS = 120;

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

const cookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: "strict",
  path: "/",
} as const;

const problemStatus: Record<PairingProblem["reason"], number> = {
  closed: 409,
  busy: 429,
  invalidName: 400,
  notApproved: 409,
  expired: 410,
};

const problem = (error: PairingRefused) =>
  HttpServerResponse.jsonUnsafe(
    { reason: error.reason, message: error.message } satisfies PairingProblem,
    { status: problemStatus[error.reason] },
  );

const decodePairingInput = Schema.decodeUnknownOption(PairingRequestInput);

const DeviceRoutes = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const devices = yield* Devices;
    const pairing = yield* Pairing;
    const config = yield* ServerConfig;
    const names = yield* EnvironmentName;

    const build = yield* readBuild;

    const sessionOf = (device: Device, renew: boolean) =>
      Effect.map(SubscriptionRef.get(names.current), (name): DeviceSession => ({
        device: { id: device.id, name: device.name, permissions: device.permissions },
        environment: { id: config.environment.id, name },
        renew,
        build,
      }));

    const authenticated = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      return yield* devices.authenticate(
        request.cookies[DEVICE_COOKIE],
        request.headers[LOGIN_HEADER],
      );
    });

    const withDeviceCookie = (response: HttpServerResponse.HttpServerResponse, secret: string) =>
      HttpServerResponse.setCookieUnsafe(response, DEVICE_COOKIE, secret, {
        ...cookieOptions,
        maxAge: `${DEVICE_COOKIE_MAX_AGE_SECONDS} seconds`,
      });

    yield* router.add(
      "POST",
      PAIRING_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const body = yield* Effect.option(request.json);
        const input = Option.flatMap(body, decodePairingInput);
        if (Option.isNone(input)) {
          const value = Option.getOrNull(body);
          const name =
            typeof value === "object" && value !== null && "name" in value ? value.name : null;
          return HttpServerResponse.jsonUnsafe(
            {
              reason: "invalidName",
              message:
                typeof name === "string"
                  ? (deviceNameProblem(name) ?? "Give this device a name.")
                  : "Give this device a name.",
            } satisfies PairingProblem,
            { status: 400 },
          );
        }
        return yield* pairing
          .request({
            name: input.value.name,
            userAgent: request.headers["user-agent"],
            login: request.headers[LOGIN_HEADER],
            forwardedFor: request.headers["x-forwarded-for"],
            previous: request.cookies[PAIRING_COOKIE],
          })
          .pipe(
            Effect.map((created) =>
              HttpServerResponse.setCookieUnsafe(
                HttpServerResponse.jsonUnsafe(created.ticket),
                PAIRING_COOKIE,
                created.secret,
                {
                  ...cookieOptions,
                  maxAge: `${created.ticket.expiresIn + PAIRING_COOKIE_GRACE_SECONDS} seconds`,
                },
              ),
            ),
            Effect.catchTag("PairingRefused", (error) => Effect.succeed(problem(error))),
          );
      }),
    );

    yield* router.add(
      "GET",
      PAIRING_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const status = yield* pairing.status(request.cookies[PAIRING_COOKIE]);
        return HttpServerResponse.jsonUnsafe({ status });
      }),
    );

    yield* router.add(
      "POST",
      PAIRING_COLLECT_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        return yield* pairing
          .collect(request.cookies[PAIRING_COOKIE], request.headers[LOGIN_HEADER])
          .pipe(
            Effect.flatMap((issued) =>
              Effect.map(sessionOf(issued.device, false), (session) =>
                HttpServerResponse.expireCookieUnsafe(
                  withDeviceCookie(HttpServerResponse.jsonUnsafe(session), issued.secret),
                  PAIRING_COOKIE,
                  cookieOptions,
                ),
              ),
            ),
            Effect.catchTag("PairingRefused", (error) => Effect.succeed(problem(error))),
          );
      }),
    );

    yield* router.add(
      "GET",
      DEVICE_PATH,
      Effect.gen(function* () {
        const grant = yield* authenticated;
        if (Result.isFailure(grant)) return linkFirst(grant.failure);
        return HttpServerResponse.jsonUnsafe(
          yield* sessionOf(grant.success.device, grant.success.renew),
        );
      }),
    );

    yield* router.add(
      "POST",
      DEVICE_RENEW_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const grant = yield* authenticated;
        if (Result.isFailure(grant)) return linkFirst(grant.failure);
        if (grant.success.previous) {
          return HttpServerResponse.jsonUnsafe(yield* sessionOf(grant.success.device, false));
        }
        const renewed = yield* devices.renew(
          grant.success.device.id,
          request.cookies[DEVICE_COOKIE] ?? "",
        );
        if (Option.isNone(renewed)) {
          const current = yield* authenticated;
          if (Result.isFailure(current)) return linkFirst(current.failure);
          return HttpServerResponse.jsonUnsafe(yield* sessionOf(current.success.device, false));
        }
        return withDeviceCookie(
          HttpServerResponse.jsonUnsafe(yield* sessionOf(renewed.value.device, false)),
          renewed.value.secret,
        );
      }),
    );

    yield* router.add(
      "POST",
      DEVICE_SIGN_OUT_PATH,
      Effect.gen(function* () {
        const grant = yield* authenticated;
        if (Result.isSuccess(grant)) yield* devices.revoke(grant.success.device.id);
        return HttpServerResponse.expireCookieUnsafe(
          Result.isSuccess(grant)
            ? HttpServerResponse.empty({ status: 204 })
            : linkFirst(grant.failure),
          DEVICE_COOKIE,
          cookieOptions,
        );
      }),
    );
  }),
);

const AbsentRoutes = HttpRouter.use((router) =>
  Effect.forEach(ABSENT_PATHS, (path) =>
    router.add("*", path, HttpServerResponse.text("Not found", { status: 404 })),
  ),
);

export const RemoteRoutes = Layer.mergeAll(
  RemoteGuard,
  ProbeRoute,
  DeviceRoutes,
  RemoteRpcRoute,
  AbsentRoutes,
  RemoteStaticRoute,
);

export const RemoteServe = Layer.effectDiscard(
  Effect.gen(function* () {
    const listener = yield* RemoteListener;
    const handler = yield* HttpRouter.toHttpEffect(RemoteRoutes);
    yield* listener.install(handler);
  }),
);
