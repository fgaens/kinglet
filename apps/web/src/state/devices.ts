import type { Device, DeviceSession, PairingWindow } from "@kinglet/contracts";
import { Cause, Effect, Stream } from "effect";
import { Atom } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";
import { subscribe } from "../rpc/subscribe.ts";

export type PairingView =
  | { readonly _tag: "opening" }
  | PairingWindow
  | { readonly _tag: "failed"; readonly message: string };

export const deviceSessionAtom = Atom.make<DeviceSession | null>(null).pipe(Atom.keepAlive);

export const devicesAtom = Atom.make<ReadonlyArray<Device> | null>(null).pipe(Atom.keepAlive);

export const devicesEventsAtom = KingletClient.runtime.atom((get) =>
  Effect.gen(function* () {
    const client = yield* KingletClient;
    yield* subscribe(
      client("devices.events", undefined),
      (devices) => Effect.sync(() => get.set(devicesAtom, devices)),
      () => [],
    );
  }),
);

export const pairingViewAtom = Atom.make<PairingView>({ _tag: "opening" }).pipe(Atom.keepAlive);

const failureMessage = (cause: Cause.Cause<unknown>) => {
  const failure = Cause.findErrorOption(cause);
  return failure._tag === "Some" &&
    typeof failure.value === "object" &&
    failure.value !== null &&
    "message" in failure.value
    ? String(failure.value.message)
    : "Link a device closed because the connection to Kinglet dropped.";
};

export const pairingAtom = KingletClient.runtime.atom((get) =>
  Effect.gen(function* () {
    const client = yield* KingletClient;
    get.set(pairingViewAtom, { _tag: "opening" });
    yield* client("devices.openPairing", undefined).pipe(
      Stream.runForEach((window) => Effect.sync(() => get.set(pairingViewAtom, window))),
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          if (!Cause.hasInterruptsOnly(cause))
            get.set(pairingViewAtom, { _tag: "failed", message: failureMessage(cause) });
        }),
      ),
    );
  }),
);

export const matchDeviceAtom = KingletClient.mutation("devices.match");

export const approveDeviceAtom = KingletClient.mutation("devices.approve");

export const denyDeviceAtom = KingletClient.mutation("devices.deny");

export const setDevicePermissionsAtom = KingletClient.mutation("devices.setPermissions");

export const revokeDeviceAtom = KingletClient.mutation("devices.revoke");
