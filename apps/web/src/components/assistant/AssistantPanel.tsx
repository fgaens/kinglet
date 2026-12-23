import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  AgentProviderKind,
  AgentQuestion,
  AssistantThread,
  MessageId,
  ProviderStatus,
  QuestionAnswers,
  RuntimeMode,
  ThreadDetail,
  ThreadId,
  ThreadItem,
  ThreadItemId,
  ThreadUsage,
} from "@kinglet/contracts";
import {
  exportFileName,
  formatCost,
  formatTokens,
  speakableText,
  threadToMarkdown,
  toolLabel,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  Download,
  ListChecks,
  ListPlus,
  MessageCircleQuestion,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wrench,
  X,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { dictationSupported, useDictation } from "../../lib/dictation.ts";
import { speechSupported, useSpeech } from "../../lib/speech.ts";
import { messageDetailAtom, noticeAtom, selectedMessageIdAtom } from "../../state/mail.ts";
import {
  createThreadAtom,
  deleteThreadAtom,
  interruptThreadAtom,
  providersAtom,
  answerQuestionAtom,
  respondApprovalAtom,
  sendQueuedAtom,
  unqueueAtom,
  retryThreadAtom,
  selectedThreadIdAtom,
  sendToThreadAtom,
  threadDetailAtom,
  threadsAtom,
  usageOpenAtom,
} from "../../state/agents.ts";
import { AssistantText } from "./AssistantText.tsx";
import { SuggestionChips } from "./SuggestionChips.tsx";
import { UsageMeter, UsageOverview } from "./UsageOverview.tsx";
import { Button, IconButton } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { DictationPreview, MicButton } from "../ui/MicButton.tsx";
import { Select } from "../ui/Field.tsx";

const failureText = (cause: Cause.Cause<{ readonly message: string }>) => {
  const error = Cause.findErrorOption(cause);
  return error._tag === "Some" ? error.value.message : "Something went wrong";
};

const usable = (status: ProviderStatus) => status.installed && status.authenticated;

const statusLabel = (thread: AssistantThread) => {
  switch (thread.status._tag) {
    case "running":
      return "Working…";
    case "awaitingApproval":
      return "Needs approval";
    case "awaitingAnswer":
      return "Has a question";
    case "error":
      return "Error";
    case "idle":
      return null;
  }
};

const usageLabel = (usage: ThreadUsage) => {
  if (usage.turns === 0) return null;
  const tokens = `${formatTokens(usage.inputTokens + usage.outputTokens)} tokens`;
  return usage.costUsd === null ? tokens : `${tokens} · ${formatCost(usage.costUsd)}`;
};

const usageTitle = (usage: ThreadUsage) =>
  `${usage.inputTokens.toLocaleString()} in · ${usage.outputTokens.toLocaleString()} out · ${usage.turns} ${usage.turns === 1 ? "turn" : "turns"}`;

function UsageText(props: { readonly usage: ThreadUsage }) {
  const label = usageLabel(props.usage);
  if (label === null) return null;
  return (
    <span className="shrink-0 text-xs text-muted tabular-nums" title={usageTitle(props.usage)}>
      {label}
    </span>
  );
}

function StatusDot(props: { readonly thread: AssistantThread }) {
  const color =
    props.thread.status._tag === "running"
      ? "bg-accent animate-pulse"
      : props.thread.status._tag === "awaitingApproval" ||
          props.thread.status._tag === "awaitingAnswer"
        ? "bg-warning"
        : props.thread.status._tag === "error"
          ? "bg-danger"
          : "bg-border";
  return <span className={`size-2 shrink-0 rounded-full ${color}`} />;
}

const composerClass =
  "max-h-48 min-h-10 w-full resize-none rounded-md border border-border bg-surface-raised px-2.5 py-2 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20";

function Composer(props: {
  readonly placeholder: string;
  readonly running: boolean;
  readonly disabled?: boolean;
  readonly onSend: (text: string) => Promise<boolean>;
  readonly onStop?: () => void;
  readonly queueWhileRunning?: boolean;
  readonly children?: ReactNode;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const dictation = useDictation(field, text, setText);
  const queueing = props.running && props.queueWhileRunning === true;
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (text.trim() === "" || busy || (props.running && !queueing)) return;
    dictation.stop();
    setBusy(true);
    const ok = await props.onSend(text.trim());
    setBusy(false);
    if (ok) setText("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 border-t border-border p-3">
      {props.children}
      <DictationPreview text={dictation.interim} />
      <div className="flex items-end gap-2">
        <textarea
          ref={field}
          aria-label="Message the assistant"
          className={composerClass}
          rows={2}
          value={text}
          placeholder={queueing ? "Queue a follow-up…" : props.placeholder}
          disabled={props.disabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {dictationSupported ? (
          <MicButton
            listening={dictation.listening}
            onToggle={dictation.toggle}
            className="shrink-0"
          />
        ) : null}
        {queueing ? (
          <Button
            type="submit"
            aria-label="Queue"
            title="Send after the current reply"
            disabled={busy || text.trim() === ""}
          >
            <ListPlus className="size-4" />
          </Button>
        ) : null}
        {props.running ? (
          <Button aria-label="Stop" onClick={props.onStop}>
            <Square className="size-3.5 fill-current" />
          </Button>
        ) : (
          <Button
            type="submit"
            variant="primary"
            aria-label="Send"
            disabled={busy || props.disabled || text.trim() === ""}
          >
            <Send className="size-4" />
          </Button>
        )}
      </div>
    </form>
  );
}

function ToolCallRow(props: { readonly item: Extract<ThreadItem, { _tag: "ToolCall" }> }) {
  const [open, setOpen] = useState(false);
  const { item } = props;
  return (
    <div className="rounded-md border border-border text-xs">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-muted hover:text-foreground"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
        <Wrench className="size-3.5" />
        <span className="min-w-0 flex-1 truncate">{toolLabel(item.name)}</span>
        <span className={item.status === "failed" ? "text-danger" : ""}>
          {item.status === "running" ? "running…" : item.status}
        </span>
      </button>
      {open ? (
        <div className="flex flex-col gap-2 border-t border-border p-2.5">
          <pre className="overflow-x-auto font-mono whitespace-pre-wrap text-muted">
            {item.input}
          </pre>
          {item.output === null ? null : (
            <pre className="max-h-48 overflow-auto font-mono whitespace-pre-wrap">
              {item.output}
            </pre>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ApprovalCard(props: {
  readonly threadId: ThreadId;
  readonly item: Extract<ThreadItem, { _tag: "Approval" }>;
  readonly onError: (message: string) => void;
}) {
  const respond = useAtomSet(respondApprovalAtom, { mode: "promiseExit" });
  const { item } = props;
  const [busy, setBusy] = useState(false);
  const decide = async (decision: "approve" | "decline") => {
    if (busy) return;
    setBusy(true);
    const exit = await respond({
      payload: { threadId: props.threadId, approvalId: item.id, decision },
    });
    setBusy(false);
    if (Exit.isFailure(exit)) props.onError(failureText(exit.cause));
  };
  return (
    <div
      className={`rounded-lg border p-3 text-sm ${item.status === "pending" ? "border-warning bg-warning/10" : "border-border"}`}
    >
      <div className="flex items-center gap-2 font-medium">
        <CircleAlert className="size-4 text-warning" />
        <span className="min-w-0 flex-1 truncate">Allow: {toolLabel(item.toolName)}</span>
        {item.status === "pending" ? null : (
          <span className="text-xs text-muted">{item.status}</span>
        )}
      </div>
      {item.detail === "" ? null : (
        <pre className="mt-2 max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted">
          {item.detail}
        </pre>
      )}
      {item.status === "pending" ? (
        <div className="mt-3 flex justify-end gap-2">
          <Button disabled={busy} onClick={() => decide("decline")}>
            <X className="size-4" /> Decline
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => decide("approve")}>
            <Check className="size-4" /> Approve
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const answersFor = (
  questions: ReadonlyArray<AgentQuestion>,
  selected: ReadonlyArray<ReadonlyArray<string>>,
  other: ReadonlyArray<string>,
) =>
  questions.map((question, index) => {
    const typed = (other[index] ?? "").trim();
    const picked = selected[index] ?? [];
    if (!question.multiSelect) return typed === "" ? picked.slice(0, 1) : [typed];
    return typed === "" ? [...picked] : [...picked, typed];
  });

function QuestionCard(props: {
  readonly threadId: ThreadId;
  readonly item: Extract<ThreadItem, { _tag: "Question" }>;
  readonly onError: (message: string) => void;
}) {
  const answer = useAtomSet(answerQuestionAtom, { mode: "promiseExit" });
  const { item } = props;
  const [selected, setSelected] = useState<ReadonlyArray<ReadonlyArray<string>>>(() =>
    item.questions.map(() => []),
  );
  const [other, setOther] = useState<ReadonlyArray<string>>(() => item.questions.map(() => ""));
  const [busy, setBusy] = useState(false);
  const pending = item.status === "pending";
  const answers = answersFor(item.questions, selected, other);
  const complete = answers.every((entry) => entry.length > 0);

  const toggle = (index: number, label: string, multiSelect: boolean) => {
    setSelected((current) =>
      current.map((entry, position) => {
        if (position !== index) return entry;
        if (!multiSelect) return entry[0] === label ? [] : [label];
        return entry.includes(label) ? entry.filter((value) => value !== label) : [...entry, label];
      }),
    );
    if (!multiSelect)
      setOther((current) => current.map((value, position) => (position === index ? "" : value)));
  };

  const type = (index: number, value: string, multiSelect: boolean) => {
    setOther((current) => current.map((entry, position) => (position === index ? value : entry)));
    if (!multiSelect && value !== "")
      setSelected((current) => current.map((entry, position) => (position === index ? [] : entry)));
  };

  const submit = async (payload: QuestionAnswers | null) => {
    setBusy(true);
    const exit = await answer({
      payload: { threadId: props.threadId, questionId: item.id, answers: payload },
    });
    setBusy(false);
    if (Exit.isFailure(exit)) props.onError(failureText(exit.cause));
  };

  return (
    <div
      className={`rounded-lg border p-3 text-sm ${pending ? "border-accent bg-accent-soft/40" : "border-border"}`}
    >
      <div className="flex items-center gap-2 font-medium">
        <MessageCircleQuestion className="size-4 text-accent" />
        <span className="min-w-0 flex-1 truncate">
          {item.questions.length === 1 ? "Question" : `${item.questions.length} questions`}
        </span>
        {pending ? null : (
          <span className="text-xs text-muted">
            {item.status === "skipped" ? "Skipped" : "Answered"}
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-col gap-3">
        {item.questions.map((question, index) => (
          <fieldset key={question.question} className="flex flex-col gap-1.5" disabled={!pending}>
            <legend className="mb-1.5 flex items-baseline gap-2">
              <span className="rounded bg-surface px-1.5 py-0.5 text-xs text-muted">
                {question.header}
              </span>
              <span>{question.question}</span>
            </legend>
            {pending ? (
              <>
                {question.options.map((option) => {
                  const active = (selected[index] ?? []).includes(option.label);
                  return (
                    <button
                      key={option.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggle(index, option.label, question.multiSelect)}
                      className={`flex flex-col items-start rounded-md border px-2.5 py-1.5 text-left transition-colors ${active ? "border-accent bg-accent-soft" : "border-border hover:bg-surface"}`}
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        {active ? <Check className="size-3.5 text-accent" /> : null}
                        {option.label}
                      </span>
                      {option.description === "" ? null : (
                        <span className="text-xs text-muted">{option.description}</span>
                      )}
                    </button>
                  );
                })}
                <input
                  aria-label={`Other answer to ${question.header}`}
                  placeholder="Other…"
                  value={other[index] ?? ""}
                  onChange={(event) => type(index, event.target.value, question.multiSelect)}
                  className="h-8 rounded-md border border-border bg-surface-raised px-2.5 text-sm outline-none focus:border-accent"
                />
                {question.multiSelect ? (
                  <span className="text-xs text-muted">Pick one or more.</span>
                ) : null}
              </>
            ) : (
              <p className="text-muted">{item.answers?.[index]?.join(", ") ?? "No answer"}</p>
            )}
          </fieldset>
        ))}
      </div>
      {pending ? (
        <div className="mt-3 flex justify-end gap-2">
          <Button disabled={busy} onClick={() => submit(null)}>
            Skip
          </Button>
          <Button variant="primary" disabled={busy || !complete} onClick={() => submit(answers)}>
            <Send className="size-3.5" /> Answer
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ReadAloudButton(props: { readonly itemId: ThreadItemId; readonly text: string }) {
  const { speaking, toggle } = useSpeech();
  if (!speechSupported) return null;
  const key = `reply:${props.itemId}`;
  const active = speaking === key;
  return (
    <div
      className={`mt-1 ${active ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}`}
    >
      <IconButton
        aria-label={active ? "Stop reading" : "Read aloud"}
        title={active ? "Stop reading" : "Read aloud"}
        aria-pressed={active}
        className="size-6"
        onClick={() => toggle(key, speakableText(props.text))}
      >
        {active ? (
          <Square className="size-3 fill-current text-accent" />
        ) : (
          <Volume2 className="size-3.5" />
        )}
      </IconButton>
    </div>
  );
}

export function UserMessageView(props: {
  readonly item: Extract<ThreadItem, { _tag: "UserMessage" }>;
}) {
  const { item } = props;
  if (item.run === undefined)
    return (
      <div className="ml-8 self-end rounded-lg bg-accent-soft px-3 py-2 text-sm whitespace-pre-wrap">
        {item.text}
      </div>
    );
  return (
    <div
      role="note"
      aria-label="Rule run"
      className="ml-8 flex flex-col gap-0.5 self-end rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-sm"
    >
      <span className="flex items-center gap-1.5 text-xs font-medium text-accent">
        <ListChecks className="size-3.5" />
        Rule run
      </span>
      <span className="whitespace-pre-wrap">{item.text}</span>
    </div>
  );
}

function Item(props: {
  readonly threadId: ThreadId;
  readonly item: ThreadItem;
  readonly onError: (message: string) => void;
}) {
  const { item } = props;
  switch (item._tag) {
    case "UserMessage":
      return <UserMessageView item={item} />;
    case "AssistantMessage":
      return (
        <div className="group text-sm leading-relaxed [overflow-wrap:anywhere]">
          <AssistantText text={item.text} />
          {item.streaming ? (
            <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-accent align-middle" />
          ) : (
            <ReadAloudButton itemId={item.id} text={item.text} />
          )}
        </div>
      );
    case "ToolCall":
      return <ToolCallRow item={item} />;
    case "Approval":
      return <ApprovalCard threadId={props.threadId} item={item} onError={props.onError} />;
    case "Question":
      return <QuestionCard threadId={props.threadId} item={item} onError={props.onError} />;
    case "Notice":
      return (
        <p className={`text-xs ${item.level === "error" ? "text-danger" : "text-muted"}`}>
          {item.text}
        </p>
      );
  }
}

function RetryBar(props: {
  readonly thread: AssistantThread;
  readonly onError: (message: string | null) => void;
}) {
  const retry = useAtomSet(retryThreadAtom, { mode: "promiseExit" });
  const statuses = AsyncResult.getOrElse(useAtomValue(providersAtom), () => []);
  const [busy, setBusy] = useState(false);
  const others = statuses.filter(
    (status) => usable(status) && status.kind !== props.thread.provider,
  );
  const run = async (provider: AgentProviderKind) => {
    setBusy(true);
    props.onError(null);
    const exit = await retry({ payload: { threadId: props.thread.id, provider } });
    setBusy(false);
    if (Exit.isFailure(exit)) props.onError(failureText(exit.cause));
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
      <span className="mr-auto text-xs text-muted">This turn failed.</span>
      <Button variant="ghost" disabled={busy} onClick={() => run(props.thread.provider)}>
        <RotateCcw className="size-3.5" /> Retry
      </Button>
      {others.map((status) => (
        <Button key={status.kind} disabled={busy} onClick={() => run(status.kind)}>
          Retry with {status.label}
        </Button>
      ))}
    </div>
  );
}

function QueuedList(props: {
  readonly thread: AssistantThread;
  readonly running: boolean;
  readonly onError: (message: string | null) => void;
}) {
  const unqueue = useAtomSet(unqueueAtom, { mode: "promiseExit" });
  const sendQueued = useAtomSet(sendQueuedAtom, { mode: "promiseExit" });
  const { thread } = props;
  if (thread.queued.length === 0) return null;
  const run = async (exit: Promise<Exit.Exit<void, { readonly message: string }>>) => {
    props.onError(null);
    const result = await exit;
    if (Exit.isFailure(result)) props.onError(failureText(result.cause));
  };
  return (
    <div className="flex flex-col gap-1.5" aria-label="Queued messages">
      <span className="text-xs text-muted">
        {props.running
          ? `Queued · sent after ${thread.provider === "claude" ? "Claude" : "Codex"} replies`
          : "Queue paused"}
      </span>
      {thread.queued.map((message) => (
        <div
          key={message.id}
          className="flex items-start gap-1 rounded-md border border-dashed border-border px-2.5 py-1.5 text-sm"
        >
          <span className="line-clamp-2 min-w-0 flex-1 whitespace-pre-wrap text-muted">
            {message.run === undefined ? null : <span className="font-medium">Rule run · </span>}
            {message.text}
          </span>
          {props.running ? null : (
            <IconButton
              aria-label="Send queued message"
              title="Send now"
              className="size-6"
              onClick={() =>
                void run(sendQueued({ payload: { threadId: thread.id, queuedId: message.id } }))
              }
            >
              <Send className="size-3.5" />
            </IconButton>
          )}
          <IconButton
            aria-label="Remove queued message"
            title="Remove"
            className="size-6"
            onClick={() =>
              void run(unqueue({ payload: { threadId: thread.id, queuedId: message.id } }))
            }
          >
            <X className="size-3.5" />
          </IconButton>
        </div>
      ))}
    </div>
  );
}

const downloadMarkdown = (detail: ThreadDetail) => {
  const url = URL.createObjectURL(
    new Blob([threadToMarkdown(detail)], { type: "text/markdown;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = exportFileName(detail.thread.title);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
};

function ThreadView(props: { readonly threadId: ThreadId; readonly onBack: () => void }) {
  const result = useAtomValue(threadDetailAtom(props.threadId));
  const setNotice = useAtomSet(noticeAtom);
  const copyMarkdown = async (detail: ThreadDetail) => {
    const copied = await navigator.clipboard.writeText(threadToMarkdown(detail)).then(
      () => true,
      () => false,
    );
    setNotice({
      id: Date.now(),
      text: copied ? "Copied as Markdown" : "Could not copy to the clipboard",
    });
  };
  const detail = AsyncResult.getOrElse(result, () => null);
  const send = useAtomSet(sendToThreadAtom, { mode: "promiseExit" });
  const interrupt = useAtomSet(interruptThreadAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteThreadAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const items = detail?.items ?? [];
  const lastText = items.at(-1);
  const scrollKey = `${items.length}:${lastText?._tag === "AssistantMessage" ? lastText.text.length : 0}`;

  const scrolledFor = useRef("");
  useEffect(() => {
    if (scrolledFor.current === scrollKey) return;
    scrolledFor.current = scrollKey;
    if (pinned.current) bottom.current?.scrollIntoView({ block: "end" });
  });

  if (detail === null) {
    return (
      <p className="p-4 text-sm text-muted">
        {AsyncResult.isFailure(result) ? "This conversation is gone." : "Loading…"}
      </p>
    );
  }
  const running =
    detail.thread.status._tag === "running" ||
    detail.thread.status._tag === "awaitingApproval" ||
    detail.thread.status._tag === "awaitingAnswer";
  return (
    <>
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
        <IconButton aria-label="All conversations" onClick={props.onBack}>
          <ArrowLeft className="size-4" />
        </IconButton>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{detail.thread.title}</span>
        <UsageText usage={detail.thread.usage} />
        <span className="rounded bg-surface px-1.5 py-0.5 text-xs text-muted capitalize">
          {detail.thread.provider}
        </span>
        <IconButton
          aria-label="Copy as Markdown"
          title="Copy as Markdown"
          onClick={() => void copyMarkdown(detail)}
        >
          <Copy className="size-4" />
        </IconButton>
        <IconButton
          aria-label="Download as Markdown"
          title="Download as Markdown"
          onClick={() => downloadMarkdown(detail)}
        >
          <Download className="size-4" />
        </IconButton>
        <IconButton aria-label="Delete conversation" onClick={() => setConfirmingDelete(true)}>
          <Trash2 className="size-4" />
        </IconButton>
      </div>
      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title="Delete this conversation?"
        description="The conversation and everything the assistant wrote in it are removed. Your mail is not affected."
        confirmLabel="Delete conversation"
        onConfirm={async () => {
          const exit = await remove({ payload: { threadId: props.threadId } });
          if (Exit.isFailure(exit)) return failureText(exit.cause);
          props.onBack();
          return null;
        }}
      />
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(event) => {
          const view = event.currentTarget;
          pinned.current = view.scrollHeight - view.scrollTop - view.clientHeight < 80;
        }}
      >
        <div className="flex flex-col gap-3 p-4">
          {detail.items.map((item) => (
            <Item key={item.id} threadId={props.threadId} item={item} onError={setError} />
          ))}
          {detail.thread.status._tag === "running" && lastText?._tag !== "AssistantMessage" ? (
            <p className="text-xs text-muted">Thinking…</p>
          ) : null}
          <div ref={bottom} />
        </div>
      </div>
      {detail.thread.status._tag === "error" ? (
        <RetryBar thread={detail.thread} onError={setError} />
      ) : null}
      {error === null ? null : <p className="px-3 pt-2 text-xs text-danger">{error}</p>}
      <Composer
        placeholder="Reply…"
        running={running}
        queueWhileRunning
        onStop={() => void interrupt({ payload: { threadId: props.threadId } })}
        onSend={async (text) => {
          setError(null);
          pinned.current = true;
          const exit = await send({ payload: { threadId: props.threadId, text } });
          if (Exit.isFailure(exit)) {
            setError(failureText(exit.cause));
            return false;
          }
          return true;
        }}
      >
        <QueuedList thread={detail.thread} running={running} onError={setError} />
      </Composer>
    </>
  );
}

function ProviderHelp(props: { readonly statuses: ReadonlyArray<ProviderStatus> }) {
  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      <p className="text-muted">
        Kinglet uses the coding agents installed on this computer. None is ready yet:
      </p>
      <ul className="flex flex-col gap-2">
        {props.statuses.map((status) => (
          <li key={status.kind} className="rounded-md border border-border p-3">
            <div className="font-medium">{status.label}</div>
            <div className="text-xs text-muted">{status.message}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NewThread(props: { readonly statuses: ReadonlyArray<ProviderStatus> }) {
  const available = props.statuses.filter(usable);
  const [provider, setProvider] = useState<AgentProviderKind | null>(null);
  const [mode, setMode] = useState<RuntimeMode>("approval-required");
  const [aboutMessage, setAboutMessage] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const create = useAtomSet(createThreadAtom, { mode: "promiseExit" });
  const setSelected = useAtomSet(selectedThreadIdAtom);
  const messageId = useAtomValue(selectedMessageIdAtom);
  const chosen = provider ?? available[0]?.kind ?? null;
  return (
    <>
      <SuggestionChips
        messageId={aboutMessage ? messageId : null}
        provider={chosen}
        mode={mode}
        className="border-t border-border px-3 pt-3"
      />
      <Composer
        placeholder={
          messageId !== null && aboutMessage ? "Ask about this email…" : "Ask the assistant…"
        }
        running={false}
        disabled={chosen === null}
        onSend={async (text) => {
          if (chosen === null) return false;
          setError(null);
          const exit = await create({
            payload: {
              provider: chosen,
              mode,
              contextMessageId: aboutMessage ? messageId : null,
              text,
            },
          });
          if (Exit.isFailure(exit)) {
            setError(failureText(exit.cause));
            return false;
          }
          setSelected(exit.value.id);
          return true;
        }}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Select
            aria-label="Agent"
            className="h-7 text-xs"
            value={chosen ?? ""}
            onChange={(event) => setProvider(event.target.value as AgentProviderKind)}
          >
            {available.map((status) => (
              <option key={status.kind} value={status.kind}>
                {status.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Permissions"
            className="h-7 text-xs"
            value={mode}
            onChange={(event) => setMode(event.target.value as RuntimeMode)}
          >
            <option value="approval-required">Ask before acting</option>
            <option value="full-access">Full access</option>
          </Select>
          {messageId === null ? null : (
            <MessageChip messageId={messageId} on={aboutMessage} onToggle={setAboutMessage} />
          )}
        </div>
        {error === null ? null : <p className="text-xs text-danger">{error}</p>}
      </Composer>
    </>
  );
}

function MessageChip(props: {
  readonly messageId: MessageId;
  readonly on: boolean;
  readonly onToggle: (on: boolean) => void;
}) {
  const detail = AsyncResult.getOrElse(
    useAtomValue(messageDetailAtom(props.messageId)),
    () => null,
  );
  return (
    <label className="flex min-w-0 items-center gap-1.5 text-muted">
      <input
        type="checkbox"
        checked={props.on}
        onChange={(event) => props.onToggle(event.target.checked)}
      />
      <span className="max-w-48 truncate">About “{detail?.summary.subject || "this email"}”</span>
    </label>
  );
}

function ThreadList(props: { readonly onOpen: (id: ThreadId) => void }) {
  const threads = AsyncResult.getOrElse(useAtomValue(threadsAtom), () => []);
  if (threads.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted">
        <Sparkles className="size-6 text-accent" />
        Ask about an email, draft a reply or plan your inbox.
      </div>
    );
  }
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto">
      {threads.map((thread) => (
        <li key={thread.id}>
          <button
            type="button"
            className="flex w-full items-center gap-2 border-b border-border px-4 py-2.5 text-left hover:bg-surface"
            onClick={() => props.onOpen(thread.id)}
          >
            <StatusDot thread={thread} />
            <span className="min-w-0 flex-1 truncate text-sm">{thread.title}</span>
            <UsageText usage={thread.usage} />
            <span className="shrink-0 text-xs text-muted">
              {[
                statusLabel(thread) ?? thread.provider,
                ...(thread.queued.length > 0 ? [`${thread.queued.length} queued`] : []),
              ].join(" · ")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function AssistantPanel(props: { readonly onClose: () => void }) {
  const statuses = AsyncResult.getOrElse(useAtomValue(providersAtom), () => null);
  const [selected, setSelected] = useAtom(selectedThreadIdAtom);
  const usageOpen = useAtomValue(usageOpenAtom);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <Sparkles className="size-4 text-accent" />
        <h2 className="flex-1 text-sm font-semibold">Assistant</h2>
        <UsageMeter />
        {selected === null ? null : (
          <IconButton aria-label="New conversation" onClick={() => setSelected(null)}>
            <Plus className="size-4" />
          </IconButton>
        )}
        <IconButton aria-label="Close assistant" className="-mr-2" onClick={props.onClose}>
          <X className="size-4" />
        </IconButton>
      </header>
      {usageOpen ? <UsageOverview /> : null}
      {statuses === null ? (
        <p className="p-4 text-sm text-muted">Checking agents…</p>
      ) : selected !== null ? (
        <ThreadView key={selected} threadId={selected} onBack={() => setSelected(null)} />
      ) : statuses.some(usable) ? (
        <>
          <ThreadList onOpen={setSelected} />
          <NewThread statuses={statuses} />
        </>
      ) : (
        <ProviderHelp statuses={statuses} />
      )}
    </div>
  );
}
