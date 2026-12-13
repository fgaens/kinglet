import { Atom } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";

export const screenerKeys = ["screener"] as const;

export const pendingSendersAtom = KingletClient.query(
  "screener.senders",
  { decision: "pending" },
  { reactivityKeys: screenerKeys },
);

export const deniedSendersAtom = KingletClient.query(
  "screener.senders",
  { decision: "denied" },
  { reactivityKeys: screenerKeys },
);

export const screenerSummaryAtom = KingletClient.query("screener.summary", undefined, {
  reactivityKeys: screenerKeys,
});

export const decideSendersAtom = KingletClient.mutation("screener.decide");
export const suggestSendersAtom = KingletClient.mutation("screener.suggest");

export const selectedSenderAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);
