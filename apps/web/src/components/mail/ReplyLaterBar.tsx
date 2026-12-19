import { useAtomSet } from "@effect/atom-react";
import { draftProgress, type ReplyLaterEntry } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { Crosshair, Sparkles } from "lucide-react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { useDefaultProvider } from "../../hooks/useStartThread.ts";
import { useReplyLater } from "../../hooks/useReplyLater.ts";
import { noticeAtom } from "../../state/mail.ts";
import { draftAllRepliesAtom, replyLaterKeys, waitingEntries } from "../../state/replyLater.ts";
import { Button } from "../ui/Button.tsx";

export const draftStatusText = (entries: ReadonlyArray<ReplyLaterEntry>) => {
  const progress = draftProgress(waitingEntries(entries));
  if (progress.pending > 0) {
    const done = progress.ready + progress.failed;
    return `Drafting ${done + 1} of ${done + progress.pending}…`;
  }
  if (progress.ready === 0 && progress.failed === 0) return null;
  const ready = progress.ready === 1 ? "1 draft ready" : `${progress.ready} drafts ready`;
  return progress.failed === 0 ? ready : `${ready}, ${progress.failed} failed`;
};

export function ReplyLaterBar() {
  const replyLater = useReplyLater();
  const provider = useDefaultProvider();
  const draftAll = useAtomSet(draftAllRepliesAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  const blocked = useChangesBlocked();
  const waiting = waitingEntries(replyLater.entries);
  const snoozed = replyLater.entries.length - waiting.length;
  const status = draftStatusText(replyLater.entries);
  const drafting = draftProgress(waiting).pending > 0;

  const prepare = async () => {
    if (provider === null) return;
    const exit = await draftAll({ payload: { provider }, reactivityKeys: replyLaterKeys });
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      setNotice({
        id: Date.now(),
        text: error._tag === "Some" ? error.value.message : "Could not start drafting",
      });
    } else if (exit.value.queued === 0) {
      setNotice({ id: Date.now(), text: "Every conversation already has a draft" });
    }
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-xs text-muted">
      <span className="min-w-0 flex-1 truncate">
        {status ?? (snoozed > 0 ? `${snoozed} snoozed` : "Oldest first")}
        {status !== null && snoozed > 0 ? ` · ${snoozed} snoozed` : ""}
      </span>
      {provider === null ? null : (
        <Button
          variant="ghost"
          className="h-7 px-2 text-xs"
          disabled={waiting.length === 0 || drafting || blocked}
          onClick={() => void prepare()}
        >
          <Sparkles className="size-3.5 text-accent" /> Draft all
        </Button>
      )}
      <Button
        variant="primary"
        className="h-7 px-2 text-xs"
        disabled={waiting.length === 0}
        onClick={replyLater.focus}
      >
        <Crosshair className="size-3.5" /> Focus &amp; Reply
      </Button>
    </div>
  );
}
