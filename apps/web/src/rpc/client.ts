import { BrowserSocket } from "@effect/platform-browser";
import { DeviceAccess, KingletRpcs, type DeviceSession } from "@kinglet/contracts";
import { Effect, Layer, Schedule } from "effect";
import { Atom, AtomRpc } from "effect/reactivity";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { isDeviceSignedOut } from "./device.ts";
import { clientProtocols, isSignedOut, storedKey } from "./session.ts";

export type ConnectionState = "connecting" | "connected" | "disconnected" | "signedOut";

export const connectionStateAtom = Atom.make<ConnectionState>("connecting").pipe(Atom.keepAlive);

export const deviceSessionAtom = Atom.make<DeviceSession | null>(null).pipe(Atom.keepAlive);

const wsUrl = () => {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
};

export class KingletClient extends AtomRpc.Service<KingletClient>()("KingletClient", {
  group: KingletRpcs.middleware(DeviceAccess),
  protocol: (get) => {
    const linked = get.registry.get(deviceSessionAtom) !== null;
    const setState = (state: ConnectionState) =>
      Effect.sync(() => get.registry.set(connectionStateAtom, state));
    return RpcClient.layerProtocolSocket({
      retryTransientErrors: true,
      retryPolicy: Schedule.min([Schedule.exponential("250 millis"), Schedule.spaced("5 seconds")]),
      onTransientError: () =>
        Effect.flatMap(
          Effect.promise(() => (linked ? isDeviceSignedOut() : isSignedOut(storedKey()))),
          (signedOut) => setState(signedOut ? "signedOut" : "disconnected"),
        ),
    }).pipe(
      Layer.provide(
        Layer.succeed(RpcClient.ConnectionHooks, {
          onConnect: setState("connected"),
          onDisconnect: setState("disconnected"),
        }),
      ),
      Layer.provide(BrowserSocket.layerWebSocket(wsUrl(), { protocols: clientProtocols(linked) })),
      Layer.provide(RpcSerialization.layerJson),
    );
  },
}) {}

export const serverInfoAtom = KingletClient.query("server.getInfo", undefined);
