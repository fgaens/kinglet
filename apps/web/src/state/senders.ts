import type { PendingMode, SenderListInput, SideDestination } from "@kinglet/contracts";
import { Atom } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";

export const senderKeys = ["senders"] as const;

export const destinationChangeKeys = [
  "senders",
  "screener",
  "mailboxes",
  "messages:allInboxes",
  "messages:senderViews",
];

export const destinationSummaryAtom = KingletClient.query("senders.summary", undefined, {
  reactivityKeys: senderKeys,
});

export const bundlesKey = (destination: SideDestination, pending: PendingMode = "hide") =>
  pending === "show" ? `${destination}|show` : destination;

export const bundlesAtom = Atom.family((key: string) => {
  const [destination, pending] = key.split("|") as [SideDestination, "show" | undefined];
  return KingletClient.query(
    "senders.bundles",
    pending === "show" ? { destination, pending } : { destination },
    { reactivityKeys: ["senders", "messages:senderViews"] },
  );
});

export const senderListKey = (input: SenderListInput) => JSON.stringify(input);

export const senderListAtom = Atom.family((key: string) =>
  KingletClient.query("senders.list", JSON.parse(key) as SenderListInput, {
    reactivityKeys: senderKeys,
  }),
);

export const setDestinationAtom = KingletClient.mutation("senders.setDestination");
export const setNotifyAtom = KingletClient.mutation("senders.setNotify");

export const customNotifyInput: SenderListInput = { customNotify: true, limit: 500 };
export const customNotifyAtom = senderListAtom(senderListKey(customNotifyInput));
export const suggestDestinationsAtom = KingletClient.mutation("senders.suggest");
export const applySuggestionsAtom = KingletClient.mutation("senders.applySuggestions");
