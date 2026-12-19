import {
  DeviceAccess,
  DeviceAccessError,
  DeviceRpcs,
  rpcAccess,
  type DeviceId,
  type DevicePermission,
  type DeviceRefusal,
  type DeviceRefusalReason,
} from "@kinglet/contracts";
import { Context, Deferred, Effect, Layer, Option, Result, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { RpcSerialization, RpcServer } from "effect/rpc";
import { DEVICE_COOKIE, Devices, type DeviceSocket } from "./Devices.ts";
import { RemoteAccess } from "./RemoteAccess.ts";

export const REMOTE_SOCKET_PATH = "/ws";
export const LOGIN_HEADER = "tailscale-user-login";

export const linkFirst = (reason: DeviceRefusalReason = "signedOut") =>
  HttpServerResponse.jsonUnsafe({ reason } satisfies DeviceRefusal, { status: 401 });

export class RemoteCaller extends Context.Service<
  RemoteCaller,
  {
    readonly deviceId: DeviceId;
    readonly name: string;
    readonly permissions: ReadonlyArray<DevicePermission>;
  }
>()("kinglet/remote/RemoteCaller") {}

class BoundSocket extends Context.Service<BoundSocket, DeviceSocket>()(
  "kinglet/remote/BoundSocket",
) {}

const refusals = {
  signedOut: new DeviceAccessError({
    reason: "signedOut",
    message: "This device is no longer linked to Kinglet.",
  }),
  permission: new DeviceAccessError({
    reason: "permission",
    message: "This device is not allowed to do that. The host can change its permissions.",
  }),
} as const;

export const RemoteRpcRoute = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const devices = yield* Devices;
    const remote = yield* RemoteAccess;
    const bound = new Map<number, DeviceSocket>();
    const { protocol, httpEffect } = yield* RpcServer.makeProtocolWithHttpEffectWebsocket;

    const deviceProtocol = RpcServer.Protocol.of({
      ...protocol,
      run: (write) =>
        protocol.run((clientId, message) =>
          Effect.flatMap(Effect.serviceOption(BoundSocket), (socket) => {
            if (Option.isSome(socket) && !bound.has(clientId)) bound.set(clientId, socket.value);
            return write(clientId, message);
          }),
        ),
    });

    const access = DeviceAccess.of((effect, { client, rpc }) =>
      Effect.gen(function* () {
        const socket = bound.get(client.id);
        if (socket === undefined) return yield* refusals.signedOut;
        if ((yield* remote.serving) === null) return yield* refusals.signedOut;
        const refusal = yield* devices.checkSocket(socket, rpcAccess(rpc._tag));
        if (refusal !== null) return yield* refusals[refusal];
        return yield* Effect.provideService(effect, RemoteCaller, {
          deviceId: socket.deviceId,
          name: socket.name,
          permissions: socket.permissions,
        });
      }),
    );

    yield* RpcServer.make(DeviceRpcs, {
      onDisconnect: (clientId) => Effect.sync(() => bound.delete(clientId)),
    }).pipe(
      Effect.provideService(RpcServer.Protocol, deviceProtocol),
      Effect.provideService(DeviceAccess, access),
      Effect.forkScoped,
    );

    yield* remote.changes.pipe(
      Stream.mapEffect(() => remote.serving),
      Stream.map((route) => (route === null ? null : `${route.origin} ${route.port}`)),
      Stream.changes,
      Stream.drop(1),
      Stream.runForEach(() => devices.closeAllSockets),
      Effect.forkScoped,
    );

    const unbind = (socket: DeviceSocket) =>
      Effect.sync(() => {
        for (const [clientId, value] of bound) if (value === socket) bound.delete(clientId);
      }).pipe(Effect.andThen(devices.releaseSocket(socket)));

    yield* router.add(
      "GET",
      REMOTE_SOCKET_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const grant = yield* devices.authenticate(
          request.cookies[DEVICE_COOKIE],
          request.headers[LOGIN_HEADER],
        );
        if (Result.isFailure(grant)) return linkFirst(grant.failure);
        const socket = yield* devices.bindSocket(grant.success.device.id);
        if (Option.isNone(socket)) return linkFirst();
        return yield* Effect.raceFirst(
          httpEffect.pipe(Effect.provideService(BoundSocket, socket.value)),
          Effect.as(Deferred.await(socket.value.closed), HttpServerResponse.empty()),
        ).pipe(Effect.ensuring(unbind(socket.value)));
      }),
    );
  }),
).pipe(Layer.provide(RpcSerialization.layerJson));
