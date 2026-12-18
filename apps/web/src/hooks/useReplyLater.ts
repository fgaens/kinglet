import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { findEntryFor, type MessageId, type ReplyLaterId } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { startFocus } from "../lib/focusReply.ts";
import { noticeAtom } from "../state/mail.ts";
import {
  addToReplyLaterAtom,
  entryIds,
  focusReplyAtom,
  pileMessageIds,
  removeFromReplyLaterAtom,
  replyLaterAtom,
  replyLaterKeys,
} from "../state/replyLater.ts";

const failureText = (cause: Cause.Cause<{ readonly message: string }>) => {
  const error = Cause.findErrorOption(cause);
  return error._tag === "Some" ? error.value.message : "Something went wrong";
};

export const addedText = (added: number, requested: number) =>
  requested === 1
    ? added === 1
      ? "Added to Reply later"
      : "Already in Reply later"
    : `Added ${added} to Reply later`;

export function useReplyLater() {
  const result = useAtomValue(replyLaterAtom);
  const entries = AsyncResult.getOrElse(result, () => []);
  const add = useAtomSet(addToReplyLaterAtom, { mode: "promiseExit" });
  const remove = useAtomSet(removeFromReplyLaterAtom, { mode: "promiseExit" });
  const setFocus = useAtomSet(focusReplyAtom);
  const setNotice = useAtomSet(noticeAtom);
  const notify = (text: string) => setNotice({ id: Date.now(), text });

  const addMessages = async (
    messageIds: ReadonlyArray<MessageId>,
  ): Promise<ReadonlyArray<ReplyLaterId> | null> => {
    if (messageIds.length === 0) return null;
    const exit = await add({
      payload: { messageIds: [messageIds[0]!, ...messageIds.slice(1)] },
      reactivityKeys: replyLaterKeys,
    });
    if (Exit.isFailure(exit)) {
      notify(failureText(exit.cause));
      return null;
    }
    notify(addedText(exit.value.added, messageIds.length));
    return exit.value.ids;
  };

  const removeEntries = async (
    ids: ReadonlyArray<ReplyLaterId>,
    text = "Removed from Reply later",
  ) => {
    if (ids.length === 0) return false;
    const exit = await remove({
      payload: { ids: [ids[0]!, ...ids.slice(1)] },
      reactivityKeys: replyLaterKeys,
    });
    if (Exit.isFailure(exit)) {
      notify(failureText(exit.cause));
      return false;
    }
    if (text !== "") notify(text);
    return true;
  };

  const toggle = (messageId: MessageId) => {
    const entry = findEntryFor(entries, messageId);
    return entry === null
      ? addMessages([messageId]).then((ids) => ids !== null)
      : removeEntries([entry.id]);
  };

  const focus = () => {
    const ids = entryIds(entries);
    if (ids.length === 0) {
      notify("Nothing is waiting in Reply later");
      return;
    }
    setFocus(startFocus(ids));
  };

  return {
    entries,
    loaded: AsyncResult.isSuccess(result),
    inPile: pileMessageIds(entries),
    entryFor: (messageId: MessageId) => findEntryFor(entries, messageId),
    addMessages,
    removeEntries,
    toggle,
    focus,
  };
}

export type ReplyLaterActions = ReturnType<typeof useReplyLater>;
