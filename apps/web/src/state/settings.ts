import { Effect } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";
import { subscribe } from "../rpc/subscribe.ts";

export const settingsAtom = KingletClient.query("settings.get", undefined, {
  reactivityKeys: ["settings"],
});

export const updateSettingsAtom = KingletClient.mutation("settings.update");

export const learnWritingStyleAtom = KingletClient.mutation("writingStyle.learn");

export const runRuleAtom = KingletClient.mutation("rules.run");

export const agentAccessAtom = KingletClient.query("agentAccess.list", undefined, {
  reactivityKeys: ["agentAccess"],
});

export const createAccessTokenAtom = KingletClient.mutation("agentAccess.create");

export const revokeAccessTokenAtom = KingletClient.mutation("agentAccess.revoke");

const settingsKeys = [
  "settings",
  "screener",
  "senders",
  "mailboxes",
  "messages:allInboxes",
  "messages:senderViews",
];

export const settingsEventsAtom = KingletClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* KingletClient;
      yield* subscribe(
        client("settings.events", undefined),
        () => Reactivity.invalidate(settingsKeys),
        () => [...settingsKeys, "agentAccess"],
      );
    }),
  )
  .pipe(Atom.keepAlive);
