import { useAtomValue } from "@effect/atom-react";
import {
  findEntryFor,
  type MessageDetail,
  type MessageId,
  type ReplyLaterEntry,
} from "@kinglet/contracts";
import { AsyncResult } from "effect/reactivity";
import {
  Archive,
  ArrowLeft,
  Bell,
  BellOff,
  Flag,
  Forward,
  Mail,
  MailOpen,
  MessageSquareReply,
  Paperclip,
  Reply,
  ReplyAll,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from "lucide-react";
import { useEffect } from "react";
import { ASSISTANT_NOT_ALLOWED_TEXT, useAssistantAllowed } from "../../hooks/useDevice.ts";
import type { MessageActions } from "../../hooks/useMessageActions.ts";
import { displayName, formatAddressList, formatBytes, formatFullDate } from "../../lib/format.ts";
import { speechSupported, useSpeech } from "../../lib/speech.ts";
import { messageDetailAtom, selectedMessageIdAtom, triageAtom } from "../../state/mail.ts";
import { replyLaterAtom } from "../../state/replyLater.ts";
import { SuggestionChips } from "../assistant/SuggestionChips.tsx";
import { Button, IconButton } from "../ui/Button.tsx";
import { HtmlBody, PlainTextBody } from "./EmailBody.tsx";
import { MoveSenderMenu } from "./MoveSenderMenu.tsx";
import { NotifyMenu } from "./NotifyMenu.tsx";
import { MessageUnsubscribe } from "./UnsubscribeControl.tsx";
import { SnoozeMenu } from "./SnoozeMenu.tsx";
import { TriageBadge } from "./TriageBar.tsx";
import { WorkItemLinks } from "./WorkItemLinks.tsx";

export function Toolbar(props: {
  readonly actions: MessageActions;
  readonly onAsk: (() => void) | null;
}) {
  const { actions } = props;
  const current = actions.current;
  return (
    <div className="flex shrink-0 items-center gap-0.5" role="toolbar" aria-label="Message actions">
      {props.onAsk === null ? null : (
        <>
          <IconButton
            aria-label="Ask assistant (.)"
            title="Ask assistant (.)"
            onClick={props.onAsk}
          >
            <Sparkles className="size-4 text-accent" />
          </IconButton>
          <span className="mx-1 h-5 w-px bg-border" />
        </>
      )}
      <IconButton aria-label="Reply (r)" title="Reply (r)" onClick={() => actions.reply("reply")}>
        <Reply className="size-4" />
      </IconButton>
      <IconButton
        aria-label="Reply all (a)"
        title="Reply all (a)"
        onClick={() => actions.reply("replyAll")}
      >
        <ReplyAll className="size-4" />
      </IconButton>
      <IconButton
        aria-label="Forward (f)"
        title="Forward (f)"
        onClick={() => actions.reply("forward")}
      >
        <Forward className="size-4" />
      </IconButton>
      <span className="mx-1 h-5 w-px bg-border" />
      <IconButton
        aria-label="Archive (e)"
        title="Archive (e)"
        disabled={current === null}
        onClick={actions.archive}
      >
        <Archive className="size-4" />
      </IconButton>
      <IconButton
        aria-label="Delete (#)"
        title="Delete (#)"
        disabled={current === null}
        onClick={actions.trash}
      >
        <Trash2 className="size-4" />
      </IconButton>
      <SnoozeMenu actions={actions} />
      <MoveSenderMenu actions={actions} />
      <NotifyMenu actions={actions} />
      <IconButton
        aria-label={actions.muted ? "Unmute conversation (m)" : "Mute conversation (m)"}
        title={actions.muted ? "Unmute conversation (m)" : "Mute conversation (m)"}
        aria-pressed={actions.muted}
        disabled={current === null}
        onClick={actions.toggleMute}
      >
        {actions.muted ? <Bell className="size-4 text-accent" /> : <BellOff className="size-4" />}
      </IconButton>
      <IconButton
        aria-label={actions.inReplyLater ? "Remove from Reply later (l)" : "Add to Reply later (l)"}
        title={actions.inReplyLater ? "Remove from Reply later (l)" : "Add to Reply later (l)"}
        aria-pressed={actions.inReplyLater}
        disabled={current === null}
        onClick={actions.toggleReplyLater}
      >
        <MessageSquareReply
          className={`size-4 ${actions.inReplyLater ? "fill-accent-soft text-accent" : ""}`}
        />
      </IconButton>
      {speechSupported ? (
        <IconButton
          aria-label={actions.readingAloud ? "Stop reading (v)" : "Read aloud (v)"}
          title={actions.readingAloud ? "Stop reading (v)" : "Read aloud (v)"}
          aria-pressed={actions.readingAloud}
          disabled={current === null}
          onClick={actions.toggleReadAloud}
        >
          {actions.readingAloud ? (
            <Square className="size-3.5 fill-current text-accent" />
          ) : (
            <Volume2 className="size-4" />
          )}
        </IconButton>
      ) : null}
      <IconButton
        aria-label={current?.flags.flagged ? "Unflag (s)" : "Flag (s)"}
        title={current?.flags.flagged ? "Unflag (s)" : "Flag (s)"}
        aria-pressed={current?.flags.flagged ?? false}
        disabled={current === null}
        onClick={actions.toggleFlag}
      >
        <Flag className={`size-4 ${current?.flags.flagged ? "fill-warning text-warning" : ""}`} />
      </IconButton>
      <IconButton
        aria-label={current?.flags.seen === false ? "Mark read (u)" : "Mark unread (u)"}
        title={current?.flags.seen === false ? "Mark read (u)" : "Mark unread (u)"}
        disabled={current === null}
        onClick={actions.toggleRead}
      >
        {current?.flags.seen === false ? (
          <MailOpen className="size-4" />
        ) : (
          <Mail className="size-4" />
        )}
      </IconButton>
    </div>
  );
}

function TriageLine(props: { readonly messageId: MessageId }) {
  const triage = AsyncResult.getOrElse(useAtomValue(triageAtom), () => []).find(
    (entry) => entry.messageId === props.messageId,
  );
  if (triage === undefined) return null;
  return (
    <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm">
      <TriageBadge triage={triage} />
      {triage.reason === "" ? null : (
        <>
          <span className="sr-only"> · </span>
          <span className="text-muted">{triage.reason}</span>
        </>
      )}
    </p>
  );
}

function SuggestedReply(props: {
  readonly messageId: MessageId;
  readonly onReview: (entry: ReplyLaterEntry) => void;
}) {
  const entries = AsyncResult.getOrElse(useAtomValue(replyLaterAtom), () => []);
  const entry = findEntryFor(entries, props.messageId);
  const draft = entry?.draft ?? null;
  if (entry === null || draft === null || draft.status === "failed") return null;
  return (
    <section
      aria-label="Suggested reply"
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3"
    >
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted">
        <Sparkles className="size-3.5 text-accent" />
        Suggested reply
        {draft.status === "pending" ? (
          <span role="status">· Drafting…</span>
        ) : draft.stale ? (
          <span>(older)</span>
        ) : null}
      </h3>
      {draft.status === "ready" ? (
        <>
          <p className="line-clamp-6 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
            {draft.text}
          </p>
          <div className="flex justify-end">
            <Button
              variant="primary"
              className="h-7 px-2 text-xs"
              onClick={() => props.onReview(entry)}
            >
              Review and send
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}

export function MessageBody(props: {
  readonly messageId: MessageId;
  readonly detail: MessageDetail;
  readonly onReviewDraft: (entry: ReplyLaterEntry) => void;
}) {
  const { detail } = props;
  const assistantAllowed = useAssistantAllowed();
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{detail.summary.subject || "(no subject)"}</h2>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
          <span>
            <span className="font-medium">{displayName(detail.summary.from[0])}</span>{" "}
            <span className="text-muted">{detail.summary.from[0]?.address}</span>
          </span>
          <time className="text-xs text-muted">{formatFullDate(detail.summary.date)}</time>
        </div>
        <p className="text-xs text-muted">To: {formatAddressList(detail.summary.to)}</p>
        {detail.summary.cc.length > 0 ? (
          <p className="text-xs text-muted">Cc: {formatAddressList(detail.summary.cc)}</p>
        ) : null}
        <TriageLine messageId={props.messageId} />
        {detail.unsubscribe === null ? null : (
          <MessageUnsubscribe messageId={props.messageId} detail={detail} />
        )}
      </div>
      <SuggestedReply messageId={props.messageId} onReview={props.onReviewDraft} />
      <WorkItemLinks detail={detail} />
      {assistantAllowed ? (
        <SuggestionChips messageId={props.messageId} />
      ) : (
        <p className="text-xs text-muted" role="note">
          {ASSISTANT_NOT_ALLOWED_TEXT}
        </p>
      )}
      {detail.html !== null ? (
        <HtmlBody html={detail.html} />
      ) : (
        <PlainTextBody text={detail.text ?? ""} />
      )}
      {detail.attachments.filter((a) => !a.inline).length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {detail.attachments
            .filter((attachment) => !attachment.inline)
            .map((attachment, index) => (
              <li
                key={`${attachment.filename}-${index}`}
                className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs"
              >
                <Paperclip className="size-3.5 text-muted" />
                <span className="max-w-48 truncate">{attachment.filename}</span>
                <span className="text-muted">{formatBytes(attachment.size)}</span>
              </li>
            ))}
        </ul>
      ) : null}
    </article>
  );
}

function MessageView(props: {
  readonly messageId: MessageId;
  readonly actions: MessageActions;
  readonly onBack: () => void;
  readonly onAsk: (() => void) | null;
}) {
  const result = useAtomValue(messageDetailAtom(props.messageId));
  const detail = AsyncResult.getOrElse(result, () => null);
  const { stopKey } = useSpeech();
  useEffect(() => () => stopKey(`message:${props.messageId}`), [props.messageId, stopKey]);
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <IconButton
          aria-label="Back to messages"
          className="-ml-2 md:hidden"
          onClick={props.onBack}
        >
          <ArrowLeft className="size-5" />
        </IconButton>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {detail?.summary.subject || "(no subject)"}
        </h1>
        <Toolbar actions={props.actions} onAsk={props.onAsk} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        {detail === null ? (
          <p className="text-sm text-muted">
            {AsyncResult.isFailure(result) ? "Could not load this message." : "Loading…"}
          </p>
        ) : (
          <MessageBody
            messageId={props.messageId}
            detail={detail}
            onReviewDraft={(entry) => void props.actions.openAiDraft(entry)}
          />
        )}
      </div>
    </>
  );
}

export function Reader(props: {
  readonly actions: MessageActions;
  readonly onBack: () => void;
  readonly onAsk: (() => void) | null;
}) {
  const messageId = useAtomValue(selectedMessageIdAtom);
  if (messageId === null) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-muted">
        Select a message to read it.
        {props.onAsk === null ? null : (
          <Button variant="ghost" onClick={props.onAsk}>
            <Sparkles className="size-4 text-accent" /> Ask the assistant
          </Button>
        )}
      </div>
    );
  }
  return (
    <MessageView
      key={messageId}
      messageId={messageId}
      actions={props.actions}
      onBack={props.onBack}
      onAsk={props.onAsk}
    />
  );
}
