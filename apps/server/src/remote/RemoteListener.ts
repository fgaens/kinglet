import { NodeHttpServer } from "@effect/platform-node";
import type { RemoteListenerState } from "@kinglet/contracts";
import { Cause, Context, Effect, Exit, Layer, Scope, Semaphore } from "effect";
import { HttpServerError, HttpServerResponse, type HttpServerRequest } from "effect/http";
import { createServer } from "node:http";

const REMOTE_LISTEN_HOST = "127.0.0.1";

export type RemoteHandler = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  unknown,
  HttpServerRequest.HttpServerRequest | Scope.Scope
>;

const unavailable = Effect.succeed(
  HttpServerResponse.text("Remote access is not ready", {
    status: 503,
    headers: { "cache-control": "no-store" },
  }),
);

const failureState = (cause: Cause.Cause<unknown>): RemoteListenerState => {
  const squashed = Cause.squash(cause);
  const error = squashed instanceof HttpServerError.ServeError ? squashed.cause : squashed;
  if (typeof error === "object" && error !== null && "code" in error && error.code === "EADDRINUSE")
    return { _tag: "portInUse" };
  return { _tag: "failed", message: error instanceof Error ? error.message : String(error) };
};

const make = Effect.gen(function* () {
  const lock = Semaphore.makeUnsafe(1);
  let handler: RemoteHandler | null = null;
  let held: { readonly port: number; readonly scope: Scope.Closeable } | null = null;

  const app: RemoteHandler = Effect.suspend(() => handler ?? unavailable);

  const release = Effect.suspend(() => {
    const current = held;
    held = null;
    return current === null ? Effect.void : Scope.close(current.scope, Exit.void);
  });

  const hold = (port: number | null) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        if (held !== null && held.port === port)
          return { _tag: "listening" } satisfies RemoteListenerState;
        yield* release;
        if (port === null) return { _tag: "released" } satisfies RemoteListenerState;
        const scope = yield* Scope.make();
        const exit = yield* NodeHttpServer.make(() => createServer(), {
          host: REMOTE_LISTEN_HOST,
          port,
          gracefulShutdownTimeout: "1 second",
        }).pipe(
          Effect.flatMap((server) => server.serve(app)),
          Scope.provide(scope),
          Effect.exit,
        );
        if (Exit.isSuccess(exit)) {
          held = { port, scope };
          return { _tag: "listening" } satisfies RemoteListenerState;
        }
        yield* Scope.close(scope, exit);
        return failureState(exit.cause);
      }),
    );

  const install = (next: RemoteHandler) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        handler = next;
      }),
      () =>
        Effect.sync(() => {
          handler = null;
        }),
    );

  yield* Effect.addFinalizer(() => lock.withPermits(1)(release));

  return { hold, install };
});

export class RemoteListener extends Context.Service<RemoteListener, Effect.Success<typeof make>>()(
  "kinglet/remote/RemoteListener",
) {
  static readonly layer = Layer.effect(RemoteListener, make);
}
