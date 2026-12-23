import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  findEntryFor,
  type MessageDetail,
  type MessageId,
  type MessageSummary,
  type ReplyLaterEntry,
} from "@kinglet/contracts";
import { AsyncResult } from "effect/reactivity";
import {
  Archive,
  ArrowLeft,
  Bell,
  Clock,
  ChevronDown,
  UserRound,
  BellOff,
  Flag,
  Forward,
  Ellipsis,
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
import { lazy, Suspense, useEffect, useState } from "react";
import { ASSISTANT_NOT_ALLOWED_TEXT, useAssistantAllowed } from "../../hooks/useDevice.ts";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { useCompact } from "../../hooks/useLayout.ts";
import { useLongPress } from "../../hooks/useLongPress.ts";
import type { MessageActions } from "../../hooks/useMessageActions.ts";
import { useNow } from "../../hooks/useNow.ts";
import { displayName, formatAddressList, formatBytes, formatFullDate } from "../../lib/format.ts";
import { loadChunk } from "../../lib/homeScreen.ts";
import { speechSupported, useSpeech } from "../../lib/speech.ts";
import {
  messageDetailAtom,
  pendingDeleteAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
  triageAtom,
} from "../../state/mail.ts";
import { replyLaterAtom } from "../../state/replyLater.ts";
import { SuggestionChips } from "../assistant/SuggestionChips.tsx";
import { BackButton } from "../shell/CompactNav.tsx";
import { Button, IconButton } from "../ui/Button.tsx";
import { ActionSheet, type SheetExtra } from "./ActionSheet.tsx";
import { HtmlBody, PlainTextBody } from "./EmailBody.tsx";
import { useListTitle } from "./MessageList.tsx";
import { TriageBadge } from "./TriageBar.tsx";
import { MessageUnsubscribe } from "./UnsubscribeControl.tsx";
import { WorkItemLinks } from "./WorkItemLinks.tsx";

const MoreActions = lazy(() => loadChunk(() => import("./MoreActions.tsx")));

export function Toolbar(props: {
  readonly actions: MessageActions;
  readonly onAsk: (() => void) | null;
}) {
  const { actions } = props;
  const { current } = actions;
  const blocked = useChangesBlocked();
  const commands = [
    {
      label: "Reply all",
      key: "a",
      icon: ReplyAll,
      worksOffline: true,
      run: () => actions.reply("replyAll"),
      wide: true,
    },
    {
      label: "Forward",
      key: "f",
      icon: Forward,
      worksOffline: true,
      run: () => actions.reply("forward"),
      wide: true,
    },
    {
      label: "Snooze",
      key: "b",
      icon: Clock,
      run: actions.openSnooze,
      wide: true,
      active: actions.snoozedUntil !== null,
    },
    {
      label: current?.flags.flagged ? "Unflag" : "Flag",
      key: "s",
      icon: Flag,
      run: actions.toggleFlag,
      wide: true,
      active: current?.flags.flagged,
    },
    {
      label: current?.flags.seen === false ? "Mark read" : "Mark unread",
      key: "u",
      icon: current?.flags.seen === false ? MailOpen : Mail,
      run: actions.toggleRead,
      wide: true,
    },
    { label: "Sender options", key: "d", icon: UserRound, run: actions.openMoveSender },
    {
      label: actions.watched ? "Stop watching replies" : "Watch replies",
      key: "",
      icon: Bell,
      run: actions.toggleWatch,
    },
    {
      label: actions.muted ? "Unmute conversation" : "Mute and archive replies",
      key: "m",
      icon: BellOff,
      run: actions.toggleMute,
    },
    ...(speechSupported
      ? [
          {
            label: actions.readingAloud ? "Stop reading" : "Read aloud",
            key: "v",
            icon: actions.readingAloud ? Square : Volume2,
            worksOffline: true,
            run: actions.toggleReadAloud,
          },
        ]
      : []),
    { label: "Delete", key: "#", icon: Trash2, run: actions.trash },
  ];
  const later = actions.inReplyLater ? "Remove from Reply later (l)" : "Add to Reply later (l)";
  return (
    <div className="flex shrink-0 items-center gap-1" role="toolbar" aria-label="Message actions">
      <IconButton aria-label="Reply (r)" title="Reply (r)" onClick={() => actions.reply("reply")}>
        <Reply className="size-4" />
      </IconButton>
      <IconButton
        aria-label="Archive (e)"
        title="Archive (e)"
        disabled={!current || blocked}
        onClick={actions.archive}
      >
        <Archive className="size-4" />
      </IconButton>
      <IconButton
        aria-label={later}
        title={later}
        aria-pressed={actions.inReplyLater}
        disabled={!current || blocked}
        onClick={actions.toggleReplyLater}
      >
        <MessageSquareReply className={actions.inReplyLater ? "size-4 text-accent" : "size-4"} />
      </IconButton>
      {props.onAsk === null ? null : (
        <IconButton aria-label="Ask assistant (.)" title="Ask assistant (.)" onClick={props.onAsk}>
          <Sparkles className="size-4 text-accent" />
        </IconButton>
      )}
      <div className="hidden items-center gap-1 border-l border-border pl-1 @min-[560px]:flex">
        {commands.map(({ label, key, icon: Icon, run, wide, active, worksOffline }) =>
          wide ? (
            <IconButton
              key={label}
              aria-label={label + " (" + key + ")"}
              title={label + " (" + key + ")"}
              disabled={!current || (blocked && !worksOffline)}
              onClick={run}
              aria-pressed={active}
            >
              <Icon className={active ? "size-4 text-accent" : "size-4"} />
            </IconButton>
          ) : null,
        )}
      </div>
      <Suspense fallback={<span className="size-8" />}>
        <MoreActions commands={commands} disabled={!current} blocked={blocked} />
      </Suspense>
    </div>
  );
}

type BarSheet = "more" | "reply" | null;

export function BottomBar(props: {
  readonly actions: MessageActions;
  readonly onSheet: (sheet: Exclude<BarSheet, null>) => void;
  readonly onDeletePermanently: (message: MessageSummary) => void;
}) {
  const { actions } = props;
  const current = actions.current;
  const blocked = useChangesBlocked();
  const replyPress = useLongPress(() => props.onSheet("reply"));
  const remove = () => {
    if (current === null) return;
    if (actions.folderRole === "trash") props.onDeletePermanently(current);
    else void actions.trash();
  };
  return (
    <div
      role="toolbar"
      aria-label="Message actions"
      className="flex shrink-0 items-center justify-around border-t border-border bg-background px-2 pb-safe"
    >
      <IconButton
        aria-label="Archive"
        className="size-11"
        disabled={current === null || blocked}
        onClick={actions.archive}
      >
        <Archive className="size-5" />
      </IconButton>
      <IconButton
        aria-label="Delete"
        className="size-11"
        disabled={current === null || blocked}
        onClick={remove}
      >
        <Trash2 className="size-5" />
      </IconButton>
      <IconButton
        aria-label="Reply"
        className="size-11 touch-callout-none select-none"
        disabled={current === null}
        {...replyPress}
        onClick={() => void actions.reply("reply")}
      >
        <Reply className="size-5" />
      </IconButton>
      <IconButton
        aria-label={actions.inReplyLater ? "Remove from Reply later" : "Add to Reply later"}
        aria-pressed={actions.inReplyLater}
        className="size-11"
        disabled={current === null || blocked}
        onClick={actions.toggleReplyLater}
      >
        <MessageSquareReply
          className={`size-5 ${actions.inReplyLater ? "fill-accent-soft text-accent" : ""}`}
        />
      </IconButton>
      <IconButton
        aria-label="More"
        className="size-11"
        disabled={current === null}
        onClick={() => props.onSheet("more")}
      >
        <Ellipsis className="size-5" />
      </IconButton>
    </div>
  );
}

function BarSheets(props: {
  readonly sheet: BarSheet;
  readonly actions: MessageActions;
  readonly onClose: () => void;
  readonly onDeletePermanently: (message: MessageSummary) => void;
}) {
  const { actions } = props;
  const now = useNow(60_000);
  const scope = useAtomValue(selectedScopeAtom);
  if (props.sheet === null) return null;
  const extras: ReadonlyArray<SheetExtra> =
    props.sheet === "more" && speechSupported
      ? [
          {
            id: "readAloud",
            label: actions.readingAloud ? "Stop reading" : "Read aloud",
            run: actions.toggleReadAloud,
          },
        ]
      : [];
  return (
    <ActionSheet
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      actions={actions}
      inSearch={scope._tag === "search"}
      now={now}
      onOpenMessage={undefined}
      onDeletePermanently={props.onDeletePermanently}
      {...(props.sheet === "reply"
        ? { title: "Reply", only: ["replyAll", "forward"] as const }
        : { extras })}
    />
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
  readonly onSender: () => void;
}) {
  const { detail } = props;
  const assistantAllowed = useAssistantAllowed();
  const blocked = useChangesBlocked();
  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{detail.summary.subject || "(no subject)"}</h2>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
          <span className="min-w-0 wrap-anywhere">
            <span className="font-medium">{displayName(detail.summary.from[0])}</span>{" "}
            <span className="text-muted">{detail.summary.from[0]?.address}</span>
          </span>
          {detail.summary.from[0]?.address ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs text-accent hover:underline compact:min-h-11"
              disabled={blocked}
              onClick={props.onSender}
            >
              Sender options <ChevronDown className="size-3" />
            </button>
          ) : null}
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

function CompactMessageView(props: {
  readonly messageId: MessageId;
  readonly actions: MessageActions;
  readonly onBack: () => void;
  readonly onAsk: (() => void) | null;
  readonly detail: MessageDetail | null;
  readonly failed: boolean;
}) {
  const { detail } = props;
  const listTitle = useListTitle();
  const [sheet, setSheet] = useState<BarSheet>(null);
  const setPendingDelete = useAtomSet(pendingDeleteAtom);
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
        <BackButton label={listTitle} onClick={props.onBack} />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {detail?.summary.subject || "(no subject)"}
        </h1>
        {props.onAsk === null ? null : (
          <IconButton aria-label="Ask assistant" onClick={props.onAsk}>
            <Sparkles className="size-5 text-accent" />
          </IconButton>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        {detail === null ? (
          <p className="text-sm text-muted">
            {props.failed ? "Could not load this message." : "Loading…"}
          </p>
        ) : (
          <MessageBody
            onSender={props.actions.openMoveSender}
            messageId={props.messageId}
            detail={detail}
            onReviewDraft={(entry) => void props.actions.openAiDraft(entry)}
          />
        )}
      </div>
      <BottomBar
        actions={props.actions}
        onSheet={setSheet}
        onDeletePermanently={setPendingDelete}
      />
      <BarSheets
        sheet={sheet}
        actions={props.actions}
        onClose={() => setSheet(null)}
        onDeletePermanently={setPendingDelete}
      />
    </>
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
  const compact = useCompact();
  useEffect(() => () => stopKey(`message:${props.messageId}`), [props.messageId, stopKey]);
  if (compact)
    return (
      <CompactMessageView
        messageId={props.messageId}
        actions={props.actions}
        onBack={props.onBack}
        onAsk={props.onAsk}
        detail={detail}
        failed={AsyncResult.isFailure(result)}
      />
    );
  return (
    <>
      <header className="@container flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <IconButton
          aria-label="Back to messages"
          className="-ml-2 md:hidden"
          onClick={props.onBack}
        >
          <ArrowLeft className="size-5" />
        </IconButton>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold @max-[460px]:invisible">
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
            onSender={props.actions.openMoveSender}
            messageId={props.messageId}
            detail={detail}
            onReviewDraft={(entry) => void props.actions.openAiDraft(entry)}
          />
        )}
      </div>
    </>
  );
}

function CompactEmptyReader(props: { readonly onBack: () => void }) {
  const listTitle = useListTitle();
  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
      <BackButton label={listTitle} onClick={props.onBack} />
    </header>
  );
}

export function Reader(props: {
  readonly actions: MessageActions;
  readonly onBack: () => void;
  readonly onAsk: (() => void) | null;
}) {
  const messageId = useAtomValue(selectedMessageIdAtom);
  const compact = useCompact();
  if (messageId === null && compact) {
    return <CompactEmptyReader onBack={props.onBack} />;
  }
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
