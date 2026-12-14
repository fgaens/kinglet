import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  destinationForCategory,
  type ScreenedSender,
  type ScreeningDecision,
  type SenderDestination,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { listViewAtom, noticeAtom, unsubscribeAtom } from "../state/mail.ts";
import {
  decideSendersAtom,
  deniedSendersAtom,
  pendingSendersAtom,
  selectedSenderAtom,
} from "../state/screener.ts";

export interface ScreenerActions {
  readonly senders: ReadonlyArray<ScreenedSender> | null;
  readonly selected: string | null;
  readonly select: (address: string) => void;
  readonly next: () => void;
  readonly previous: () => void;
  readonly decide: (
    addresses: ReadonlyArray<string>,
    decision: ScreeningDecision,
    destination?: SenderDestination,
  ) => void;
  readonly denyAndUnsubscribe: (sender: ScreenedSender) => void;
  readonly allow: () => void;
  readonly deny: () => void;
}

export const decisionKeys = [
  "screener",
  "senders",
  "mailboxes",
  "messages:allInboxes",
  "messages:senderViews",
];

export const preselectedDestination = (sender: ScreenedSender): SenderDestination =>
  (sender.suggestion === null ? null : destinationForCategory(sender.suggestion.category)) ??
  sender.destination;

export const neighbour = (
  addresses: ReadonlyArray<string>,
  current: string | null,
  offset: number,
) => {
  if (addresses.length === 0) return null;
  const index = current === null ? -1 : addresses.indexOf(current);
  if (index === -1) return addresses[0] ?? null;
  return addresses[Math.min(Math.max(index + offset, 0), addresses.length - 1)] ?? null;
};

export const afterRemoval = (
  addresses: ReadonlyArray<string>,
  removed: ReadonlyArray<string>,
  current: string | null,
) => {
  if (current === null || !removed.includes(current)) return current;
  const index = addresses.indexOf(current);
  const remaining = addresses.filter((address) => !removed.includes(address));
  return (
    addresses.slice(index + 1).find((address) => !removed.includes(address)) ??
    remaining.at(-1) ??
    null
  );
};

export function useScreenerActions(): ScreenerActions | null {
  const listView = useAtomValue(listViewAtom);
  const view = listView === "screenedOut" ? "denied" : "pending";
  const pending = useAtomValue(pendingSendersAtom);
  const denied = useAtomValue(deniedSendersAtom);
  const [selectedRaw, setSelected] = useAtom(selectedSenderAtom);
  const decideMutation = useAtomSet(decideSendersAtom, { mode: "promiseExit" });
  const unsubscribeMutation = useAtomSet(unsubscribeAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  if (listView !== "screener" && listView !== "screenedOut") return null;

  const senders = AsyncResult.getOrElse(view === "denied" ? denied : pending, () => null);
  const addresses = (senders ?? []).map((sender) => sender.address);
  const selected =
    selectedRaw !== null && addresses.includes(selectedRaw) ? selectedRaw : (addresses[0] ?? null);

  const decide = (
    targets: ReadonlyArray<string>,
    decision: ScreeningDecision,
    destination?: SenderDestination,
  ) => {
    if (targets.length === 0) return;
    setSelected(afterRemoval(addresses, targets, selected));
    void decideMutation({
      payload: {
        addresses: [...targets],
        decision,
        ...(decision === "allowed" && destination !== undefined ? { destination } : {}),
      },
      reactivityKeys: decisionKeys,
    }).then((exit) => {
      if (Exit.isFailure(exit)) {
        const error = Cause.findErrorOption(exit.cause);
        setNotice({
          id: Date.now(),
          text: error._tag === "Some" ? error.value.message : "Could not save the decision",
        });
      }
    });
  };

  const denyAndUnsubscribe = (sender: ScreenedSender) => {
    const messageId = sender.unsubscribeMessageId;
    if (messageId === null) return decide([sender.address], "denied");
    void unsubscribeMutation({
      payload: { messageId },
      reactivityKeys: [`message:${messageId}`],
    }).then((exit) => {
      const failure = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : null;
      decide([sender.address], "denied");
      setNotice({
        id: Date.now(),
        text:
          failure === null
            ? `Asked ${sender.address} to unsubscribe you`
            : `Denied, but could not unsubscribe: ${failure._tag === "Some" ? failure.value.message : "the request failed"}`,
      });
    });
  };

  const decideSelected = (decision: ScreeningDecision) => {
    if (selected === null) return;
    if (view === "denied" && decision === "denied") return;
    const sender = (senders ?? []).find((entry) => entry.address === selected);
    decide(
      [selected],
      decision,
      sender === undefined || decision === "denied" ? undefined : preselectedDestination(sender),
    );
  };

  return {
    senders,
    selected,
    select: setSelected,
    next: () => setSelected(neighbour(addresses, selected, 1)),
    previous: () => setSelected(neighbour(addresses, selected, -1)),
    decide,
    denyAndUnsubscribe,
    allow: () => decideSelected("allowed"),
    deny: () => decideSelected("denied"),
  };
}
