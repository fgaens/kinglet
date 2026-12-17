import { BrowserSocket } from "@effect/platform-browser";
import { KingletRpcs } from "@kinglet/contracts";
import { Effect, Layer, Schedule } from "effect";
import { Atom, AtomRpc } from "effect/reactivity";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { signInWhenSignedOut } from "./session.ts";

export type ConnectionState = "connecting" | "connected" | "disconnected";

export const connectionStateAtom = Atom.make<ConnectionState>("connecting").pipe(Atom.keepAlive);

const wsUrl = () => {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
};

export class KingletClient extends AtomRpc.Service<KingletClient>()("KingletClient", {
  group: KingletRpcs,
  protocol: (get) => {
    const setState = (state: ConnectionState) =>
      Effect.sync(() => get.registry.set(connectionStateAtom, state));
    return RpcClient.layerProtocolSocket({
      retryTransientErrors: true,
      retryPolicy: Schedule.min([Schedule.exponential("250 millis"), Schedule.spaced("5 seconds")]),
      onTransientError: () => Effect.andThen(setState("disconnected"), signInWhenSignedOut()),
    }).pipe(
      Layer.provide(
        Layer.succeed(RpcClient.ConnectionHooks, {
          onConnect: setState("connected"),
          onDisconnect: setState("disconnected"),
        }),
      ),
      Layer.provide(BrowserSocket.layerWebSocket(wsUrl())),
      Layer.provide(RpcSerialization.layerJson),
    );
  },
}) {}

export const serverInfoAtom = KingletClient.query("server.getInfo", undefined);
