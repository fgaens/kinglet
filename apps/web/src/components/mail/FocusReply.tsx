import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  replyHeadersOf,
  snoozeOptions,
  type Account,
  type DraftId,
  type IsoDateTime,
  type MessageDetail,
  type MessageId,
  type ReplyLaterEntry,
  type SavedDraft,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  Check,
  ChevronDown,
  Clock,
  Crosshair,
  RefreshCw,
  SkipForward,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useDraftStore } from "../../hooks/useDrafts.ts";
import { useNow } from "../../hooks/useNow.ts";
import { useReplyLater } from "../../hooks/useReplyLater.ts";
import { useDefaultProvider } from "../../hooks/useStartThread.ts";
import {
  composeFor,
  currentId,
  finished,
  progressLabel,
  record,
  settle,
  summary,
  type FocusOutcome,
  type FocusState,
} from "../../lib/focusReply.ts";
import { displayName, formatFullDate } from "../../lib/format.ts";
import { composeFromSaved, findReplyDraft } from "../../state/drafts.ts";
import {
  accountsAtom,
  draftsAtom,
  getDraftAtom,
  messageDetailAtom,
  noticeAtom,
  snoozeAtom,
  type ComposeState,
} from "../../state/mail.ts";
import {
  cancelDraftsAtom,
  discardDraftAtom,
  draftAllRepliesAtom,
  draftReplyAtom,
  focusReplyAtom,
  replyLaterKeys,
  waitingEntries,
} from "../../state/replyLater.ts";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { ComposeForm, closedNotice, sameCompose } from "./ComposeDialog.tsx";
import { HtmlBody, PlainTextBody } from "./EmailBody.tsx";
import { draftStatusText } from "./ReplyLaterBar.tsx";

const failureText = (cause: Cause.Cause<{ readonly message: string }>) => {
  const error = Cause.findErrorOption(cause);
  return error._tag === "Some" ? error.value.message : "Something went wrong";
};

export const retarget = (
  initial: ComposeState,
  latest: ComposeState,
  next: ComposeState,
): ComposeState | null => (sameCompose(initial, latest) ? next : null);

export const KEPT_NOTICE = "Reply kept in Drafts";

export const summaryText = (counts: Record<FocusOutcome, number>) =>
  (
    [
      ["sent", "replied"],
      ["done", "done without reply"],
      ["snoozed", "snoozed"],
      ["skipped", "skipped"],
    ] as const
  )
    .filter(([key]) => counts[key] > 0)
    .map(([key, label]) => `${counts[key]} ${label}`)
    .join(" · ");

function EarlierMessage(props: { readonly messageId: MessageId }) {
  const detail = AsyncResult.getOrElse(
    useAtomValue(messageDetailAtom(props.messageId)),
    () => null,
  );
  if (detail === null) return <li className="text-xs text-muted">Loading…</li>;
  return (
    <li className="flex flex-col gap-1 border-l-2 border-border pl-3">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium">{displayName(detail.summary.from[0])}</span>
        <time className="text-muted">{formatFullDate(detail.summary.date)}</time>
      </div>
      <PlainTextBody text={detail.text ?? detail.summary.snippet} />
    </li>
  );
}

function Conversation(props: {
  readonly entry: ReplyLaterEntry;
  readonly detail: MessageDetail | null;
}) {
  const { entry, detail } = props;
  const earlier = entry.messageIds.filter((id) => id !== entry.messageId);
  return (
    <section
      aria-label="Conversation"
      className="flex min-h-0 flex-col overflow-y-auto border-border p-4 md:border-r md:p-6"
    >
      <h2 className="text-lg font-semibold">{entry.subject || "(no subject)"}</h2>
      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
        <span>
          <span className="font-medium">{displayName(entry.from[0])}</span>{" "}
          <span className="text-muted">{entry.from[0]?.address}</span>
        </span>
        <time className="text-xs text-muted">{formatFullDate(entry.date)}</time>
      </div>
      {earlier.length === 0 ? null : (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs text-muted">
            Earlier in this conversation ({earlier.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-3">
            {earlier.slice(-5).map((id) => (
              <EarlierMessage key={id} messageId={id} />
            ))}
          </ul>
        </details>
      )}
      <div className="mt-4">
        {detail === null ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : detail.html !== null ? (
          <HtmlBody html={detail.html} />
        ) : (
          <PlainTextBody text={detail.text ?? ""} />
        )}
      </div>
    </section>
  );
}

function SnoozeButton(props: { readonly onSnooze: (until: Date) => void }) {
  const [open, setOpen] = useState(false);
  const now = useNow(60_000);
  return (
    <div className="relative">
      <Button
        aria-haspopup="menu"
        aria-expanded={open}
        className="h-7 px-2 text-xs"
        onClick={() => setOpen(!open)}
      >
        <Clock className="size-3.5" /> Snooze <ChevronDown className="size-3" />
      </Button>
      {open ? (
        <div
          role="menu"
          className="absolute top-full right-0 z-20 mt-1 flex w-48 flex-col rounded-md border border-border bg-surface-raised p-1 shadow-lg"
        >
          {snoozeOptions(now).map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitem"
              className="rounded px-2 py-1.5 text-left text-sm hover:bg-surface"
              onClick={() => {
                setOpen(false);
                props.onSnooze(option.until);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DraftControls(props: {
  readonly entry: ReplyLaterEntry;
  readonly composerHasDraft: boolean;
  readonly onUse: (text: string) => void;
}) {
  const { entry } = props;
  const provider = useDefaultProvider();
  const draft = useAtomSet(draftReplyAtom, { mode: "promiseExit" });
  const discard = useAtomSet(discardDraftAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  const run = async (exit: Promise<Exit.Exit<void, { readonly message: string }>>) => {
    const result = await exit;
    if (Exit.isFailure(result)) setNotice({ id: Date.now(), text: failureText(result.cause) });
  };
  const request = () => {
    if (provider === null) return;
    void run(draft({ payload: { id: entry.id, provider }, reactivityKeys: replyLaterKeys }));
  };
  const state = entry.draft;
  if (state === null) {
    return provider === null ? null : (
      <Button variant="ghost" className="h-7 px-2 text-xs" onClick={request}>
        <Sparkles className="size-3.5 text-accent" /> Draft with AI
      </Button>
    );
  }
  if (state.status === "pending") {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted" role="status">
        <RefreshCw className="size-3.5 animate-spin" /> Drafting a reply…
      </span>
    );
  }
  if (state.status === "failed") {
    return (
      <span className="flex items-center gap-2 text-xs text-danger" role="status">
        Draft failed: {state.error ?? "unknown error"}
        {provider === null ? null : (
          <Button variant="ghost" className="h-7 px-2 text-xs" onClick={request}>
            Try again
          </Button>
        )}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 text-xs text-muted" role="status">
      <Sparkles className="size-3.5 text-accent" />
      {state.stale ? "AI draft (written before the newest message)" : "AI draft"}
      {props.composerHasDraft ? null : (
        <Button
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => props.onUse(state.text)}
        >
          Use draft
        </Button>
      )}
      <Button
        variant="ghost"
        className="h-7 px-2 text-xs"
        aria-label="Discard AI draft"
        onClick={() =>
          void run(discard({ payload: { id: entry.id }, reactivityKeys: replyLaterKeys }))
        }
      >
        <Trash2 className="size-3.5" />
      </Button>
    </span>
  );
}

function useSavedReply(detail: MessageDetail | null) {
  const list = useAtomValue(draftsAtom);
  const store = useDraftStore();
  const getDraft = useAtomSet(getDraftAtom, { mode: "promiseExit" });
  const [saved, setSaved] = useState<SavedDraft | null | undefined>(undefined);
  const started = useRef(false);
  const lookUp = useEffectEvent(async (shown: MessageDetail) => {
    const match = AsyncResult.isSuccess(list) ? findReplyDraft(list.value, shown) : null;
    if (match === null) {
      setSaved(null);
      return;
    }
    const exit = await getDraft({ payload: { id: match.id } });
    setSaved(Exit.isSuccess(exit) && exit.value !== null ? store.adopt(exit.value) : null);
  });
  const ready = detail !== null && AsyncResult.isNotInitial(list);
  useEffect(() => {
    if (!ready || detail === null || started.current) return;
    started.current = true;
    void lookUp(detail);
  }, [ready, detail]);
  return saved;
}

function ReplyPane(props: {
  readonly entry: ReplyLaterEntry;
  readonly detail: MessageDetail | null;
  readonly account: Account | undefined;
  readonly onSent: () => void;
  readonly onExit: () => void;
  readonly onDraftChange: (id: DraftId | null) => void;
}) {
  const [loaded, setLoaded] = useState(props.detail);
  if (props.detail !== null && props.detail !== loaded) setLoaded(props.detail);
  const detail = props.detail ?? loaded;
  const saved = useSavedReply(detail);
  if (detail === null || props.account === undefined || saved === undefined) {
    return <p className="p-6 text-sm text-muted">Loading…</p>;
  }
  return <ReplyEditor {...props} detail={detail} account={props.account} saved={saved} />;
}

function ReplyEditor(props: {
  readonly entry: ReplyLaterEntry;
  readonly detail: MessageDetail;
  readonly account: Account;
  readonly saved: SavedDraft | null;
  readonly onSent: () => void;
  readonly onExit: () => void;
  readonly onDraftChange: (id: DraftId | null) => void;
}) {
  const { entry, detail, account } = props;
  const draftText = entry.draft?.status === "ready" ? entry.draft.text : null;
  const setNotice = useAtomSet(noticeAtom);
  const [mode, setMode] = useState<"reply" | "replyAll">("reply");
  const [version, setVersion] = useState(0);
  const [initial, setInitial] = useState(() =>
    props.saved === null
      ? composeFor(detail, account, "reply", draftText)
      : composeFromSaved(props.saved),
  );
  const [latest, setLatest] = useState(initial);
  const [target, setTarget] = useState(detail.summary.id);
  const [pendingDraft, setPendingDraft] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const draftId = latest.draftId ?? null;
  const kept = dirty || draftId !== null;
  const { onDraftChange } = props;
  useEffect(() => {
    onDraftChange(draftId);
    return () => onDraftChange(null);
  }, [draftId, onDraftChange]);

  const restart = (next: ComposeState) => {
    setInitial(next);
    setLatest(next);
    setVersion(version + 1);
  };

  if (target !== detail.summary.id) {
    setTarget(detail.summary.id);
    const fresh = kept
      ? null
      : retarget(initial, latest, composeFor(detail, account, mode, draftText));
    if (fresh !== null) restart(fresh);
  }

  const switchMode = (next: "reply" | "replyAll") => {
    if (next === mode) return;
    setMode(next);
    const recipients = composeFor(detail, account, next, null);
    restart({ ...latest, to: recipients.to, cc: recipients.cc });
  };

  const replaceWithDraft = (text: string) => {
    setDirty(false);
    restart({ ...latest, text: composeFor(detail, account, mode, text).text });
  };

  const applyDraft = (text: string) => {
    if (kept) setPendingDraft(text);
    else replaceWithDraft(text);
  };

  return (
    <section aria-label="Reply" className="flex min-h-0 flex-col overflow-y-auto p-4 md:p-6">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Reply mode"
          className="flex gap-0.5 rounded-md bg-surface p-0.5"
        >
          {(["reply", "replyAll"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={mode === option}
              onClick={() => switchMode(option)}
              className={`rounded px-2.5 py-1 text-xs font-medium ${
                mode === option
                  ? "bg-surface-raised text-foreground shadow-sm"
                  : "text-muted hover:text-foreground"
              }`}
            >
              {option === "reply" ? "Reply" : "Reply all"}
            </button>
          ))}
        </div>
        <div className="ml-auto">
          <DraftControls
            entry={entry}
            composerHasDraft={draftText !== null && latest.text.startsWith(draftText)}
            onUse={applyDraft}
          />
        </div>
      </div>
      <ComposeForm
        key={`${entry.id}:${version}`}
        initial={initial}
        replyTo={{ messageId: detail.summary.id, headers: replyHeadersOf(detail) }}
        saving
        onClose={props.onExit}
        onSent={props.onSent}
        onChange={(value) => {
          setLatest(value);
          if ((value.draftId ?? null) !== (initial.draftId ?? null))
            setInitial({ ...initial, draftId: value.draftId ?? null });
          if (!sameCompose(initial, value)) setDirty(true);
        }}
        onEnded={(text) => {
          setNotice({ id: Date.now(), text });
          setDirty(false);
          restart(composeFor(detail, account, mode, draftText));
        }}
        showDiscard={false}
      />
      <ConfirmDialog
        open={pendingDraft !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDraft(null);
        }}
        title="Replace your text with the AI draft?"
        description="What you typed in this reply is replaced by the draft."
        confirmLabel="Replace"
        onConfirm={() => {
          if (pendingDraft !== null) replaceWithDraft(pendingDraft);
          setPendingDraft(null);
          return Promise.resolve(null);
        }}
      />
    </section>
  );
}

function FocusItem(props: {
  readonly entry: ReplyLaterEntry;
  readonly accounts: ReadonlyArray<Account>;
  readonly onOutcome: (outcome: FocusOutcome) => void;
  readonly onExit: () => void;
  readonly onDraftChange: (id: DraftId | null) => void;
}) {
  const { entry } = props;
  const detail = AsyncResult.getOrElse(
    useAtomValue(messageDetailAtom(entry.messageId)),
    () => null,
  );
  const replyLater = useReplyLater();
  const snooze = useAtomSet(snoozeAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);

  const done = async () => {
    if (await replyLater.removeEntries([entry.id], "")) props.onOutcome("done");
  };

  const snoozeUntil = async (until: Date) => {
    const exit = await snooze({
      payload: { messageIds: [entry.messageId], until: until.toISOString() as IsoDateTime },
      reactivityKeys: replyLaterKeys,
    });
    if (Exit.isFailure(exit)) setNotice({ id: Date.now(), text: failureText(exit.cause) });
    else props.onOutcome("snoozed");
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-b border-border px-4 py-2">
        <Button className="h-7 px-2 text-xs" onClick={() => props.onOutcome("skipped")}>
          <SkipForward className="size-3.5" /> Skip
        </Button>
        <Button className="h-7 px-2 text-xs" onClick={() => void done()}>
          <Check className="size-3.5" /> Done
        </Button>
        <SnoozeButton onSnooze={(until) => void snoozeUntil(until)} />
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,2fr)_minmax(0,3fr)] md:grid-cols-2 md:grid-rows-1">
        <Conversation entry={entry} detail={detail} />
        <ReplyPane
          key={entry.id}
          entry={entry}
          detail={detail}
          account={props.accounts.find((account) => account.id === entry.accountId)}
          onSent={() => props.onOutcome("sent")}
          onExit={props.onExit}
          onDraftChange={props.onDraftChange}
        />
      </div>
    </>
  );
}

function FocusHeader(props: {
  readonly state: FocusState;
  readonly entries: ReadonlyArray<ReplyLaterEntry>;
  readonly onExit: () => void;
}) {
  const provider = useDefaultProvider();
  const draftAll = useAtomSet(draftAllRepliesAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  const progress = progressLabel(props.state);
  const status = draftStatusText(props.entries);
  const prepare = async () => {
    if (provider === null) return;
    const exit = await draftAll({ payload: { provider }, reactivityKeys: replyLaterKeys });
    if (Exit.isFailure(exit)) setNotice({ id: Date.now(), text: failureText(exit.cause) });
  };
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
      <Crosshair className="size-4 text-accent" />
      <BaseDialog.Title className="font-semibold tracking-tight">
        Focus &amp; Reply
      </BaseDialog.Title>
      {progress === null ? null : (
        <span className="text-sm text-muted tabular-nums" aria-label="Progress">
          {progress}
        </span>
      )}
      <span className="ml-auto hidden text-xs text-muted sm:inline">{status}</span>
      {provider === null || finished(props.state) ? null : (
        <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => void prepare()}>
          <Sparkles className="size-3.5 text-accent" /> Draft all
        </Button>
      )}
      <Button className="h-7 px-2 text-xs" onClick={props.onExit}>
        <X className="size-3.5" /> Exit
      </Button>
    </header>
  );
}

export function FocusReply() {
  const [stored, setState] = useAtom(focusReplyAtom);
  const replyLater = useReplyLater();
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const waiting = waitingEntries(replyLater.entries);
  const available = new Set(waiting.map((entry) => entry.id));
  const state = stored === null || !replyLater.loaded ? stored : settle(stored, available);

  const popup = useRef<HTMLDivElement>(null);
  const cancelDrafts = useAtomSet(cancelDraftsAtom, { mode: "promiseExit" });
  const store = useDraftStore();
  const setNotice = useAtomSet(noticeAtom);
  const reply = useRef<DraftId | null>(null);
  const trackReply = useCallback((value: DraftId | null) => {
    reply.current = value;
  }, []);
  const keepReply = () => {
    const kept = reply.current;
    reply.current = null;
    if (kept === null) return;
    void store.close(kept).then((status) => {
      const text = closedNotice(status, KEPT_NOTICE);
      if (text !== null) setNotice({ id: Date.now(), text });
    });
  };
  const exit = () => {
    keepReply();
    setState(null);
    void cancelDrafts({ payload: undefined, reactivityKeys: replyLaterKeys });
  };
  const id = state === null ? null : currentId(state);
  const entry = id === null ? undefined : waiting.find((candidate) => candidate.id === id);

  return (
    <BaseDialog.Root
      open={state !== null}
      onOpenChange={(open) => {
        if (!open) exit();
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-black/40" />
        <BaseDialog.Popup
          ref={popup}
          initialFocus={popup}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-background text-foreground shadow-2xl outline-none lg:inset-4 lg:rounded-xl lg:border lg:border-border"
        >
          {state === null ? null : (
            <>
              <FocusHeader state={state} entries={replyLater.entries} onExit={exit} />
              {finished(state) ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                  <Check className="size-8 text-accent" />
                  <p className="font-medium">You went through your Reply later pile.</p>
                  <p className="text-sm text-muted">
                    {summaryText(summary(state)) || "Nothing changed."}
                  </p>
                  <Button variant="primary" onClick={exit}>
                    Close
                  </Button>
                </div>
              ) : entry === undefined ? (
                <p className="p-6 text-sm text-muted">Loading…</p>
              ) : (
                <FocusItem
                  key={entry.id}
                  entry={entry}
                  accounts={accounts}
                  onExit={exit}
                  onDraftChange={trackReply}
                  onOutcome={(outcome) => {
                    if (outcome === "sent") reply.current = null;
                    else keepReply();
                    setState(record(state, outcome, available));
                  }}
                />
              )}
            </>
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
