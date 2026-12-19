import { useAtom, useAtomSet } from "@effect/atom-react";
import {
  TRIAGE_CATEGORIES,
  TRIAGE_LABELS,
  type MessageSummary,
  type MessageTriage,
  type TriageCategory,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { MessageSquareReply, Sparkles } from "lucide-react";
import { useState } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import type { ReplyLaterActions } from "../../hooks/useReplyLater.ts";
import { useDefaultProvider } from "../../hooks/useStartThread.ts";
import { replyCandidates } from "../../state/replyLater.ts";
import { noticeAtom, runTriageAtom, triageFilterAtom } from "../../state/mail.ts";

const tones: Record<TriageCategory, string> = {
  reply: "bg-accent-soft text-accent",
  action: "bg-warning/15 text-warning",
  read: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  updates: "bg-surface text-muted",
  promotions: "bg-surface text-muted",
};

export function TriageBadge(props: { readonly triage: MessageTriage }) {
  return (
    <span
      title={props.triage.reason === "" ? undefined : props.triage.reason}
      className={`shrink-0 rounded px-1.5 py-px text-[11px] font-medium ${tones[props.triage.category]}`}
    >
      {TRIAGE_LABELS[props.triage.category]}
    </span>
  );
}

const chipClass = (active: boolean) =>
  `inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
    active
      ? "border-accent bg-accent-soft text-foreground"
      : "border-border text-muted hover:border-accent hover:text-foreground"
  }`;

export function TriageBar(props: {
  readonly messages: ReadonlyArray<MessageSummary>;
  readonly triage: ReadonlyMap<string, MessageTriage>;
  readonly replyLater: Pick<ReplyLaterActions, "inPile" | "addMessages">;
}) {
  const [filter, setFilter] = useAtom(triageFilterAtom);
  const run = useAtomSet(runTriageAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  const provider = useDefaultProvider();
  const [running, setRunning] = useState(false);
  const blocked = useChangesBlocked();

  const counts = new Map<TriageCategory, number>();
  for (const message of props.messages) {
    const category = props.triage.get(message.id)?.category;
    if (category !== undefined) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const untriaged = props.messages.filter((message) => !props.triage.has(message.id)).length;
  const candidates = replyCandidates(props.messages, props.triage, props.replyLater.inPile);

  const triage = async () => {
    if (provider === null) return;
    setRunning(true);
    const exit = await run({ payload: { provider }, reactivityKeys: ["triage"] });
    setRunning(false);
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      setNotice({
        id: Date.now(),
        text: error._tag === "Some" ? error.value.message : "Triage failed",
      });
    } else if (exit.value.remaining > 0) {
      setNotice({
        id: Date.now(),
        text: `Labelled ${exit.value.triaged} messages; ${exit.value.remaining} left. Run Triage again for more.`,
      });
    }
  };

  if (provider === null && counts.size === 0) return null;

  return (
    <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border px-4 py-2">
      {provider === null ? null : (
        <button
          type="button"
          className={chipClass(false)}
          disabled={running || blocked}
          onClick={triage}
          title={untriaged > 0 ? `${untriaged} loaded messages have no label` : undefined}
        >
          <Sparkles className="size-3 text-accent" />
          {running ? "Triaging…" : "Triage"}
        </button>
      )}
      {counts.size === 0 ? null : (
        <>
          <button
            type="button"
            className={chipClass(filter === null)}
            aria-pressed={filter === null}
            onClick={() => setFilter(null)}
          >
            All
          </button>
          {TRIAGE_CATEGORIES.filter((category) => counts.has(category)).map((category) => (
            <button
              key={category}
              type="button"
              className={chipClass(filter === category)}
              aria-pressed={filter === category}
              onClick={() => setFilter(filter === category ? null : category)}
            >
              {TRIAGE_LABELS[category]}
              <span className="tabular-nums opacity-70">{counts.get(category)}</span>
            </button>
          ))}
        </>
      )}
      {filter === "reply" && candidates.length > 0 ? (
        <button
          type="button"
          className={`${chipClass(false)} ml-auto`}
          disabled={blocked}
          onClick={() => void props.replyLater.addMessages(candidates)}
        >
          <MessageSquareReply className="size-3 text-accent" />
          Add all to Reply later
          <span className="tabular-nums opacity-70">{candidates.length}</span>
        </button>
      ) : null}
    </div>
  );
}
