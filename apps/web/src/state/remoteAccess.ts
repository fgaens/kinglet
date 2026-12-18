import type { RemoteAccess } from "@kinglet/contracts";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";
import { subscribe } from "../rpc/subscribe.ts";

export const remoteAccessAtom = Atom.make<RemoteAccess | null>(null).pipe(Atom.keepAlive);

export const remoteAccessEventsAtom = KingletClient.runtime.atom((get) =>
  Effect.gen(function* () {
    const client = yield* KingletClient;
    let checked = false;
    yield* subscribe(
      client("remoteAccess.events", undefined),
      (remote) =>
        Effect.gen(function* () {
          get.set(remoteAccessAtom, remote);
          if (checked || remote.setting?.enabled !== true || remote.route._tag !== "unchecked")
            return;
          checked = true;
          yield* Effect.ignore(client("remoteAccess.checkRoute", undefined));
        }),
      () => [],
    );
  }),
);

export const turnOnRemoteAccessAtom = KingletClient.mutation("remoteAccess.turnOn");

export const turnOffRemoteAccessAtom = KingletClient.mutation("remoteAccess.turnOff");

export const removeRemoteAccessAtom = KingletClient.mutation("remoteAccess.remove");

export const checkRemoteRouteAtom = KingletClient.mutation("remoteAccess.checkRoute");

export const dismissRemoteMovedAtom = KingletClient.mutation("remoteAccess.dismissMoved");
