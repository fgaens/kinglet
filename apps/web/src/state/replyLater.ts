import {
  isWaiting,
  type MessageId,
  type MessageTriage,
  type ReplyLaterEntry,
  type ReplyLaterId,
} from "@kinglet/contracts";
import { Atom } from "effect/reactivity";
import type { FocusState } from "../lib/focusReply.ts";
import { KingletClient } from "../rpc/client.ts";

export const replyLaterKeys = ["replyLater", "messages:replyLater"];

export const replyLaterAtom = KingletClient.query("replyLater.list", undefined, {
  reactivityKeys: ["replyLater"],
});

export const addToReplyLaterAtom = KingletClient.mutation("replyLater.add");
export const removeFromReplyLaterAtom = KingletClient.mutation("replyLater.remove");
export const draftReplyAtom = KingletClient.mutation("replyLater.draft");
export const draftAllRepliesAtom = KingletClient.mutation("replyLater.draftAll");
export const discardDraftAtom = KingletClient.mutation("replyLater.discardDraft");
export const cancelDraftsAtom = KingletClient.mutation("replyLater.cancelDrafts");

export const focusReplyAtom = Atom.make<FocusState | null>(null).pipe(Atom.keepAlive);

export const waitingEntries = (entries: ReadonlyArray<ReplyLaterEntry>) =>
  entries.filter(isWaiting);

export type RowReplyLater = "in" | "suggested" | "out";

export const rowReplyLater = (
  messageId: MessageId,
  inPile: ReadonlySet<MessageId>,
  triage: MessageTriage | undefined,
): RowReplyLater =>
  inPile.has(messageId) ? "in" : triage?.category === "reply" ? "suggested" : "out";

export const pileMessageIds = (entries: ReadonlyArray<ReplyLaterEntry>) =>
  new Set(entries.flatMap((entry) => entry.messageIds));

export const replyCandidates = (
  messages: ReadonlyArray<{ readonly id: MessageId }>,
  triage: ReadonlyMap<string, MessageTriage>,
  inPile: ReadonlySet<MessageId>,
) =>
  messages
    .filter((message) => triage.get(message.id)?.category === "reply" && !inPile.has(message.id))
    .map((message) => message.id);

export const entryIds = (entries: ReadonlyArray<ReplyLaterEntry>): ReadonlyArray<ReplyLaterId> =>
  waitingEntries(entries).map((entry) => entry.id);
