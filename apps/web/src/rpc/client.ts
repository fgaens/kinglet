import { BrowserSocket } from "@effect/platform-browser";
import { NaiRpcs } from "@nai/contracts";
import { Effect, Layer, Schedule } from "effect";
import { Atom, AtomRpc } from "effect/reactivity";
import { RpcClient, RpcSerialization } from "effect/rpc";

export type ConnectionState = "connecting" | "connected" | "disconnected";

export const connectionStateAtom = Atom.make<ConnectionState>("connecting").pipe(Atom.keepAlive);

const wsUrl = () => {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
};

export class NaiClient extends AtomRpc.Service<NaiClient>()("NaiClient", {
  group: NaiRpcs,
  protocol: (get) => {
    const setState = (state: ConnectionState) =>
      Effect.sync(() => get.registry.set(connectionStateAtom, state));
    return RpcClient.layerProtocolSocket({
      retryTransientErrors: true,
      retryPolicy: Schedule.min([Schedule.exponential("250 millis"), Schedule.spaced("5 seconds")]),
      onTransientError: () => setState("disconnected"),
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

export const serverInfoAtom = NaiClient.query("server.getInfo", undefined);
