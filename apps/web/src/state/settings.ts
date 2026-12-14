import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";

export const settingsAtom = KingletClient.query("settings.get", undefined, {
  reactivityKeys: ["settings"],
});

export const updateSettingsAtom = KingletClient.mutation("settings.update");

export const learnWritingStyleAtom = KingletClient.mutation("writingStyle.learn");

export const settingsEventsAtom = KingletClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* KingletClient;
      yield* client("settings.events", undefined).pipe(
        Stream.runForEach(() =>
          Reactivity.invalidate([
            "settings",
            "screener",
            "senders",
            "mailboxes",
            "messages:allInboxes",
            "messages:senderViews",
          ]),
        ),
        Effect.retry({ times: Number.POSITIVE_INFINITY }),
      );
    }),
  )
  .pipe(Atom.keepAlive);
