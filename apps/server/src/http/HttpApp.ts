import { KingletRpcs } from "@kinglet/contracts";
import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse, HttpStaticServer } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { ServerConfig } from "../config/ServerConfig.ts";
import { renderCallbackPage } from "../oauth/OAuthRoute.ts";
import { AppKey, SESSION_PATH, SIGN_IN_PATH } from "./AppKey.ts";
import { allowedHostnames, isAllowedHost, isAllowedOrigin } from "./origin.ts";

export const HostGuard = HttpRouter.middleware(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const allowed = allowedHostnames(config.host);
    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if (!isAllowedHost(request.headers["host"], allowed)) {
          return HttpServerResponse.text("Forbidden host", { status: 403 });
        }
        return yield* httpEffect;
      });
  }),
  { global: true },
);

export const RpcRoute = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const config = yield* ServerConfig;
    const appKey = yield* AppKey;
    const allowed = allowedHostnames(config.host);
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
        if (!isAllowedOrigin(request.headers["origin"], request.headers["host"], allowed)) {
          return HttpServerResponse.text("Forbidden origin", { status: 403 });
        }
        if (!appKey.signedIn(request.headers["cookie"])) {
          return HttpServerResponse.text("Sign in first", { status: 401 });
        }
        return yield* httpEffect;
      }),
    );
  }),
).pipe(Layer.provide(RpcSerialization.layerJson));

const signInPage = (status: number, title: string, message: string) =>
  HttpServerResponse.text(renderCallbackPage({ status, title, message }), {
    status,
    contentType: "text/html; charset=utf-8",
    headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });

export const SignInRoute = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const appKey = yield* AppKey;
    yield* router.add(
      "GET",
      SIGN_IN_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const key = new URL(request.url, "http://127.0.0.1").searchParams.get("key");
        if (appKey.matches(key)) {
          return HttpServerResponse.redirect("/", {
            status: 303,
            headers: {
              "set-cookie": appKey.setCookie,
              "cache-control": "no-store",
              "referrer-policy": "no-referrer",
            },
          });
        }
        return key === null
          ? signInPage(
              401,
              "Sign in to Kinglet",
              "Open the sign-in link Kinglet printed when it started. The Mac app signs in by itself.",
            )
          : signInPage(
              403,
              "Sign-in link not valid",
              "Open the sign-in link Kinglet printed when it last started.",
            );
      }),
    );
    yield* router.add(
      "GET",
      SESSION_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        return HttpServerResponse.empty({
          status: appKey.signedIn(request.headers["cookie"]) ? 204 : 401,
          headers: { "cache-control": "no-store" },
        });
      }),
    );
    yield* Effect.log(`Sign in from a browser: ${appKey.signInUrl}`);
  }),
);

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
