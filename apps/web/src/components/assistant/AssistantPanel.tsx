import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  AgentProviderKind,
  AssistantThread,
  MessageId,
  ProviderStatus,
  RuntimeMode,
  ThreadId,
  ThreadItem,
  ThreadUsage,
} from "@nai/contracts";
import { formatCost, formatTokens, toolLabel } from "@nai/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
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
import { messageDetailAtom, selectedMessageIdAtom } from "../../state/mail.ts";
import {
  createThreadAtom,
  deleteThreadAtom,
  interruptThreadAtom,
  providersAtom,
  respondApprovalAtom,
  retryThreadAtom,
  selectedThreadIdAtom,
  sendToThreadAtom,
  threadDetailAtom,
  threadsAtom,
  usageOpenAtom,
} from "../../state/agents.ts";
import { SuggestionChips } from "./SuggestionChips.tsx";
import { UsageMeter, UsageOverview } from "./UsageOverview.tsx";
import { Button, IconButton } from "../ui/Button.tsx";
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
      : props.thread.status._tag === "awaitingApproval"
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
  readonly children?: ReactNode;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (text.trim() === "" || busy || props.running) return;
    setBusy(true);
    const ok = await props.onSend(text.trim());
    setBusy(false);
    if (ok) setText("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 border-t border-border p-3">
      {props.children}
      <div className="flex items-end gap-2">
        <textarea
          aria-label="Message the assistant"
          className={composerClass}
          rows={2}
          value={text}
          placeholder={props.placeholder}
          disabled={props.disabled}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
        />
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
  const decide = async (decision: "approve" | "decline") => {
    const exit = await respond({
      payload: { threadId: props.threadId, approvalId: item.id, decision },
    });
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
          <Button onClick={() => decide("decline")}>
            <X className="size-4" /> Decline
          </Button>
          <Button variant="primary" onClick={() => decide("approve")}>
            <Check className="size-4" /> Approve
          </Button>
        </div>
      ) : null}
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
      return (
        <div className="ml-8 self-end rounded-lg bg-accent-soft px-3 py-2 text-sm whitespace-pre-wrap">
          {item.text}
        </div>
      );
    case "AssistantMessage":
      return (
        <div className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          {item.text}
          {item.streaming ? (
            <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-accent align-middle" />
          ) : null}
        </div>
      );
    case "ToolCall":
      return <ToolCallRow item={item} />;
    case "Approval":
      return <ApprovalCard threadId={props.threadId} item={item} onError={props.onError} />;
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

function ThreadView(props: { readonly threadId: ThreadId; readonly onBack: () => void }) {
  const result = useAtomValue(threadDetailAtom(props.threadId));
  const detail = AsyncResult.getOrElse(result, () => null);
  const send = useAtomSet(sendToThreadAtom, { mode: "promiseExit" });
  const interrupt = useAtomSet(interruptThreadAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteThreadAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const items = detail?.items ?? [];
  const lastText = items.at(-1);
  const scrollKey = `${items.length}:${lastText?._tag === "AssistantMessage" ? lastText.text.length : 0}`;

  const scrolledFor = useRef("");
  useEffect(() => {
    if (scrolledFor.current === scrollKey) return;
    scrolledFor.current = scrollKey;
    bottom.current?.scrollIntoView({ block: "end" });
  });

  if (detail === null) {
    return (
      <p className="p-4 text-sm text-muted">
        {AsyncResult.isFailure(result) ? "This conversation is gone." : "Loading…"}
      </p>
    );
  }
  const running =
    detail.thread.status._tag === "running" || detail.thread.status._tag === "awaitingApproval";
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
          aria-label="Delete conversation"
          onClick={async () => {
            const exit = await remove({ payload: { threadId: props.threadId } });
            if (Exit.isSuccess(exit)) props.onBack();
          }}
        >
          <Trash2 className="size-4" />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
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
        onStop={() => void interrupt({ payload: { threadId: props.threadId } })}
        onSend={async (text) => {
          setError(null);
          const exit = await send({ payload: { threadId: props.threadId, text } });
          if (Exit.isFailure(exit)) {
            setError(failureText(exit.cause));
            return false;
          }
          return true;
        }}
      />
    </>
  );
}

function ProviderHelp(props: { readonly statuses: ReadonlyArray<ProviderStatus> }) {
  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      <p className="text-muted">
        nai uses the coding agents installed on this computer. None is ready yet:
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
              {statusLabel(thread) ?? thread.provider}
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
