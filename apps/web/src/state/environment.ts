import type { Environment } from "@kinglet/contracts";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";
import { subscribe } from "../rpc/subscribe.ts";

export const environmentAtom = Atom.make<Environment | null>(null).pipe(Atom.keepAlive);

export const environmentEventsAtom = KingletClient.runtime
  .atom((get) =>
    Effect.gen(function* () {
      const client = yield* KingletClient;
      yield* subscribe(
        client("environment.events", undefined),
        (environment) => Effect.sync(() => get.set(environmentAtom, environment)),
        () => [],
      );
    }),
  )
  .pipe(Atom.keepAlive);

export const reloadEnvironmentAtom = KingletClient.runtime.fn((_: void, get) =>
  Effect.gen(function* () {
    const client = yield* KingletClient;
    get.set(environmentAtom, yield* client("environment.get", undefined));
  }),
);

export const renameEnvironmentAtom = KingletClient.mutation("environment.rename");
