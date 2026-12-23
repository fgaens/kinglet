import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  DeliveryHold,
  MessageId,
  MessageListScope,
  MessageSummary,
  ReplyLaterEntry,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { CheckCheck } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import type { MessageActions } from "../../hooks/useMessageActions.ts";
import { displayName, formatListDate } from "../../lib/format.ts";
import {
  listLimitAtom,
  loadOlderAtom,
  markAllReadAtom,
  messageDetailAtom,
  messageListAtom,
  messageListKey,
  noticeAtom,
  scopeKey,
  scopeKeys,
  selectedMessageIdAtom,
  showPendingAtom,
} from "../../state/mail.ts";
import { destinationChangeKeys } from "../../state/senders.ts";
import { FoldersButton } from "../shell/CompactNav.tsx";
import { Button } from "../ui/Button.tsx";
import { MessageContextMenu } from "./MessageContextMenu.tsx";
import { MessageBody, Toolbar } from "./Reader.tsx";
import { SortingBadge, SortingStatus, sortingOf } from "./SortingStatus.tsx";

const feedScope: MessageListScope = { _tag: "destination", destination: "feed" };

function OpenMessage(props: {
  readonly onSender: () => void;
  readonly messageId: MessageId;
  readonly onReviewDraft: (entry: ReplyLaterEntry) => void;
}) {
  const result = useAtomValue(messageDetailAtom(props.messageId));
  const detail = AsyncResult.getOrElse(result, () => null);
  if (detail === null) {
    return (
      <p className="px-4 pb-4 text-sm text-muted">
        {AsyncResult.isFailure(result) ? "Could not load this message." : "Loading…"}
      </p>
    );
  }
  return (
    <div className="px-4 pb-4">
      <MessageBody
        onSender={props.onSender}
        messageId={props.messageId}
        detail={detail}
        onReviewDraft={props.onReviewDraft}
      />
    </div>
  );
}

export function FeedCard(props: {
  readonly message: MessageSummary;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly sorting?: DeliveryHold | null | undefined;
  readonly children?: ReactNode;
}) {
  const { message } = props;
  const unread = !message.flags.seen;
  const ref = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (props.open) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [props.open]);
  return (
    <MessageContextMenu
      message={message}
      focusRef={button}
      render={
        <article
          ref={ref}
          aria-label={message.subject || "(no subject)"}
          aria-current={props.open ? "true" : undefined}
          className={`overflow-hidden rounded-lg border bg-surface-raised ${
            props.open ? "border-accent" : "border-border data-[popup-open]:border-accent/50"
          }`}
        />
      }
    >
      <button
        ref={button}
        type="button"
        onClick={props.onToggle}
        aria-expanded={props.open}
        className="flex w-full min-w-0 flex-col gap-1 px-4 py-3 text-left hover:bg-surface"
      >
        <div className="flex items-center gap-2 text-xs text-muted">
          {unread ? (
            <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />
          ) : null}
          <span
            className={`min-w-0 flex-1 truncate ${unread ? "font-semibold text-foreground" : ""}`}
          >
            {displayName(message.from[0])}
          </span>
          {props.sorting === undefined ? null : <SortingBadge hold={props.sorting} />}
          <time className="shrink-0 tabular-nums">{formatListDate(message.date)}</time>
        </div>
        {props.open ? null : (
          <>
            <h2 className={`text-base ${unread ? "font-semibold" : "font-medium"}`}>
              {message.subject || "(no subject)"}
            </h2>
            {message.snippet === "" ? null : (
              <p className="line-clamp-4 text-sm [overflow-wrap:anywhere] text-muted">
                {message.snippet}
              </p>
            )}
          </>
        )}
      </button>
      {props.open ? props.children : null}
    </MessageContextMenu>
  );
}

export function FeedView(props: {
  readonly actions: MessageActions;
  readonly onShowFolders: () => void;
  readonly onAsk: (() => void) | null;
}) {
  const [limit, setLimit] = useAtom(listLimitAtom(scopeKey(feedScope)));
  const showPending = useAtomValue(showPendingAtom(scopeKey(feedScope)));
  const result = useAtomValue(
    messageListAtom(messageListKey(feedScope, limit, showPending ? "show" : "hide")),
  );
  const [selectedId, setSelectedId] = useAtom(selectedMessageIdAtom);
  const markAllRead = useAtomSet(markAllReadAtom, { mode: "promiseExit" });
  const loadOlder = useAtomSet(loadOlderAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  const [busy, setBusy] = useState(false);
  const blocked = useChangesBlocked();
  const list = AsyncResult.getOrElse(result, () => null);
  const unread = list?.messages.filter((message) => !message.flags.seen).length ?? 0;

  const markAll = async () => {
    setBusy(true);
    const exit = await markAllRead({
      payload: { scope: feedScope },
      reactivityKeys: [...destinationChangeKeys, ...scopeKeys(feedScope)],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      setNotice({
        id: Date.now(),
        text: error._tag === "Some" ? error.value.message : "Could not mark the Feed read",
      });
    }
  };

  const more = async () => {
    if (list === null) return;
    if (!list.hasMoreLocal) {
      setBusy(true);
      await loadOlder({ payload: { scope: feedScope }, reactivityKeys: scopeKeys(feedScope) });
      setBusy(false);
    }
    setLimit(limit + 100);
  };

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <FoldersButton onClick={props.onShowFolders} />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">The Feed</h1>
        {result.waiting ? <span className="text-xs text-muted">Updating…</span> : null}
        <Button
          variant="ghost"
          className="h-7 px-2 text-xs"
          disabled={busy || unread === 0 || blocked}
          onClick={() => void markAll()}
        >
          <CheckCheck className="size-3.5" />
          Mark all as read
        </Button>
      </header>
      <p className="shrink-0 border-b border-border px-4 py-2 text-xs text-muted">
        Newsletters and updates to read when you have time. Quiet by default. You can turn on alerts
        for a sender or conversation.
      </p>
      <SortingStatus scope={feedScope} pending={list?.pending} />
      <div className="min-h-0 flex-1 overflow-y-auto bg-surface">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 p-4">
          {list === null ? (
            <p className="p-6 text-center text-sm text-muted">
              {AsyncResult.isFailure(result) ? "Could not load The Feed." : "Loading…"}
            </p>
          ) : list.messages.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted">
              Nothing in The Feed. Move a newsletter's sender here with "Sender options" (d).
            </p>
          ) : (
            list.messages.map((message) => (
              <FeedCard
                key={message.id}
                message={message}
                open={message.id === selectedId}
                sorting={sortingOf(list.sorting, message.id)}
                onToggle={() => setSelectedId(message.id === selectedId ? null : message.id)}
              >
                <div className="@container flex justify-end border-t border-border px-2 py-1">
                  <Toolbar actions={props.actions} onAsk={props.onAsk} />
                </div>
                <OpenMessage
                  onSender={props.actions.openMoveSender}
                  messageId={message.id}
                  onReviewDraft={(entry) => void props.actions.openAiDraft(entry)}
                />
              </FeedCard>
            ))
          )}
          {list !== null && (list.hasMoreLocal || list.hasMoreRemote) ? (
            <div className="flex justify-center">
              <Button variant="ghost" onClick={() => void more()} disabled={busy}>
                {busy ? "Loading…" : "Load older messages"}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
