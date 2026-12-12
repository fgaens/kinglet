import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Account, MessageSummary } from "@nai/contracts";
import { AsyncResult } from "effect/reactivity";
import { Flag, Menu, Paperclip, SquarePen } from "lucide-react";
import { useState } from "react";
import { displayName, formatListDate } from "../../lib/format.ts";
import {
  accountsAtom,
  listLimitAtom,
  loadOlderAtom,
  mailboxesAtom,
  messageListAtom,
  messageListKey,
  scopeKey,
  selectedMessageIdAtom,
  selectedScopeAtom,
} from "../../state/mail.ts";
import { Button, IconButton } from "../ui/Button.tsx";

const accountColors = [
  "bg-accent",
  "bg-sky-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-rose-500",
  "bg-violet-500",
];

function MessageRow(props: {
  readonly message: MessageSummary;
  readonly selected: boolean;
  readonly accountColor: string | null;
  readonly onOpen: () => void;
}) {
  const { message } = props;
  const unread = !message.flags.seen;
  return (
    <li>
      <button
        type="button"
        onClick={props.onOpen}
        aria-current={props.selected ? "true" : undefined}
        className={`flex w-full min-w-0 flex-col gap-0.5 overflow-hidden border-b border-border px-4 py-2.5 text-left ${
          props.selected ? "bg-accent-soft" : "hover:bg-surface"
        }`}
      >
        <div className="flex items-center gap-2">
          {unread ? (
            <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />
          ) : null}
          {props.accountColor === null ? null : (
            <span className={`h-3 w-1 shrink-0 rounded-full ${props.accountColor}`} />
          )}
          <span className={`min-w-0 flex-1 truncate text-sm ${unread ? "font-semibold" : ""}`}>
            {displayName(message.from[0])}
          </span>
          {message.hasAttachments ? (
            <Paperclip className="size-3.5 shrink-0 text-muted" aria-label="Has attachments" />
          ) : null}
          {message.flags.flagged ? (
            <Flag className="size-3.5 shrink-0 text-warning" aria-label="Flagged" />
          ) : null}
          <time className="shrink-0 text-xs text-muted tabular-nums">
            {formatListDate(message.date)}
          </time>
        </div>
        <span className={`truncate text-sm ${unread ? "font-medium" : "text-foreground/90"}`}>
          {message.subject || "(no subject)"}
        </span>
        {message.snippet === "" ? null : (
          <span className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-muted">
            {message.snippet}
          </span>
        )}
      </button>
    </li>
  );
}

export function MessageList(props: {
  readonly onShowFolders: () => void;
  readonly onOpenMessage: () => void;
  readonly onCompose: () => void;
}) {
  const scope = useAtomValue(selectedScopeAtom);
  const [limit, setLimit] = useAtom(listLimitAtom(scopeKey(scope)));
  const result = useAtomValue(messageListAtom(messageListKey(scope, limit)));
  const [selectedId, setSelectedId] = useAtom(selectedMessageIdAtom);
  const mailboxes = AsyncResult.getOrElse(useAtomValue(mailboxesAtom), () => []);
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const loadOlder = useAtomSet(loadOlderAtom, { mode: "promiseExit" });
  const [loadingOlder, setLoadingOlder] = useState(false);

  const title =
    scope._tag === "allInboxes"
      ? "All inboxes"
      : (mailboxes.find((m) => m.id === scope.mailboxId)?.name ?? "Folder");
  const colorFor = (accountId: Account["id"]) =>
    scope._tag === "allInboxes" && accounts.length > 1
      ? (accountColors[accounts.findIndex((a) => a.id === accountId) % accountColors.length] ??
        null)
      : null;

  const list = AsyncResult.getOrElse(result, () => null);

  const more = async () => {
    if (list === null) return;
    if (list.hasMoreLocal) {
      setLimit(limit + 100);
      return;
    }
    setLoadingOlder(true);
    await loadOlder({ payload: { scope }, reactivityKeys: [scopeKey(scope)] });
    setLoadingOlder(false);
    setLimit(limit + 100);
  };

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <IconButton
          aria-label="Show folders"
          className="-ml-2 md:hidden"
          onClick={props.onShowFolders}
        >
          <Menu className="size-5" />
        </IconButton>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {title === "INBOX" ? "Inbox" : title}
        </h1>
        {result.waiting ? <span className="text-xs text-muted">Updating…</span> : null}
        <IconButton
          aria-label="New message (c)"
          title="New message (c)"
          className="-mr-2"
          onClick={props.onCompose}
        >
          <SquarePen className="size-4" />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list === null ? (
          <p className="p-6 text-center text-sm text-muted">
            {AsyncResult.isFailure(result) ? "Could not load messages." : "Loading…"}
          </p>
        ) : list.messages.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">
            {accounts.length === 0 ? "Add an account to see your mail." : "No messages here."}
          </p>
        ) : (
          <ul>
            {list.messages.map((message) => (
              <MessageRow
                key={message.id}
                message={message}
                selected={message.id === selectedId}
                accountColor={colorFor(message.accountId)}
                onOpen={() => {
                  setSelectedId(message.id);
                  props.onOpenMessage();
                }}
              />
            ))}
          </ul>
        )}
        {list !== null && (list.hasMoreLocal || list.hasMoreRemote) ? (
          <div className="flex justify-center p-3">
            <Button variant="ghost" onClick={more} disabled={loadingOlder}>
              {loadingOlder ? "Loading…" : "Load older messages"}
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}
