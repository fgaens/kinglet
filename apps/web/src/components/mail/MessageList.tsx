import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  searchWords,
  type Account,
  type AccountColor,
  type Mailbox,
  type DeliveryHold,
  type MessageListScope,
  type SearchScope,
  type MessageSummary,
  type MessageTriage,
  type ReplyLaterDraft,
} from "@kinglet/contracts";
import { AsyncResult } from "effect/reactivity";
import { Clock, Crosshair, Flag, MessageSquareReply, Paperclip, SquarePen } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { accountColorClass, visibleAccountColors } from "../../lib/accountColors.ts";
import { displayName, formatListDate } from "../../lib/format.ts";
import { folderLabel, searchPlaces } from "../../lib/search.ts";
import { visibleMessages } from "../../lib/visibleMessages.ts";
import {
  accountsAtom,
  listLimitAtom,
  listViewAtom,
  loadOlderAtom,
  mailboxesAtom,
  messageListAtom,
  messageListKey,
  scopeKey,
  scopeKeys,
  searchFocusAtom,
  searchKey,
  searchOriginAtom,
  searchResetAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
  showPendingAtom,
  snoozesAtom,
  triageAtom,
  triageFilterAtom,
  type ListView,
} from "../../state/mail.ts";
import { useCompact } from "../../hooks/useLayout.ts";
import { useManagedOn } from "../../hooks/useDevice.ts";
import { useLongPress } from "../../hooks/useLongPress.ts";
import { useAutomationState, automationNotice } from "../../hooks/useAutomationState.ts";
import { SettingsLink } from "../settings/SettingsLink.tsx";
import { settingsAtom } from "../../state/settings.ts";
import { useReplyLater } from "../../hooks/useReplyLater.ts";
import { useSearch } from "../../hooks/useSearch.ts";
import { rowReplyLater, waitingEntries, type RowReplyLater } from "../../state/replyLater.ts";
import { FoldersButton } from "../shell/CompactNav.tsx";
import { Button, IconButton } from "../ui/Button.tsx";
import { MessageSheet, type MessageSheetProps } from "./ActionSheet.tsx";
import { MessageContextMenu, type MessageMenuProps } from "./MessageContextMenu.tsx";
import { ReplyLaterBar } from "./ReplyLaterBar.tsx";
import { SearchBar, SearchHint, ServerSearchStatus } from "./SearchBar.tsx";
import { SortingBadge, SortingStatus, sortingOf } from "./SortingStatus.tsx";
import { TriageBadge, TriageBar } from "./TriageBar.tsx";

export function ReplyLaterToggle(props: {
  readonly state: RowReplyLater;
  readonly selected: boolean;
  readonly onToggle: () => void;
}) {
  const label = props.state === "in" ? "Remove from Reply later" : "Add to Reply later";
  const visible =
    props.state === "out" ? "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" : "";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={props.state === "in"}
      onClick={props.onToggle}
      className={`flex w-9 shrink-0 items-start justify-center border-b border-border pt-3 ${
        props.selected ? "bg-accent-soft" : "hover:bg-surface"
      }`}
    >
      <MessageSquareReply
        className={`size-4 ${visible} ${
          props.state === "in"
            ? "fill-accent-soft text-accent"
            : props.state === "suggested"
              ? "text-accent"
              : "text-muted"
        }`}
      />
    </button>
  );
}

export function DraftBadge(props: { readonly draft: ReplyLaterDraft | null }) {
  const draft = props.draft;
  if (draft === null) return null;
  const tone =
    draft.status === "ready"
      ? "bg-accent-soft text-accent"
      : draft.status === "failed"
        ? "bg-danger/15 text-danger"
        : "bg-surface text-muted";
  const label =
    draft.status === "ready"
      ? draft.stale
        ? "Draft (older)"
        : "Draft ready"
      : draft.status === "failed"
        ? "Draft failed"
        : "Drafting…";
  return (
    <span
      title={draft.error ?? undefined}
      className={`shrink-0 rounded px-1.5 py-px text-[11px] font-medium ${tone}`}
    >
      {label}
    </span>
  );
}

export function MessageRow(props: {
  readonly message: MessageSummary;
  readonly selected: boolean;
  readonly accountColor: AccountColor | null;
  readonly triage: MessageTriage | undefined;
  readonly snoozedUntil: string | undefined;
  readonly replyLater?: RowReplyLater | undefined;
  readonly draft?: ReplyLaterDraft | null | undefined;
  readonly sorting?: DeliveryHold | null | undefined;
  readonly onToggleReplyLater?: (() => void) | undefined;
  readonly folder?: string | undefined;
  readonly inSearch?: boolean | undefined;
  readonly onShowMessage?: (() => void) | undefined;
  readonly menu?: ((props: MessageMenuProps) => ReactNode) | undefined;
  readonly sheet?: ((props: MessageSheetProps) => ReactNode) | undefined;
  readonly onOpen: () => void;
}) {
  const { message } = props;
  const unread = !message.flags.seen;
  const button = useRef<HTMLButtonElement>(null);
  const compact = useCompact();
  const rowClass = (replyLaterColumn: boolean) =>
    `flex w-full min-w-0 flex-1 flex-col gap-0.5 overflow-hidden border-b border-border py-2.5 pl-4 text-left ${
      replyLaterColumn ? "pr-1" : "pr-4"
    } ${props.selected ? "bg-accent-soft" : "group-data-[popup-open]:bg-surface hover:bg-surface"}`;
  const content = (
    <>
      <div className="flex items-center gap-2">
        {unread ? (
          <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />
        ) : null}
        {props.accountColor === null ? null : (
          <span
            className={`h-3 w-1 shrink-0 rounded-full ${accountColorClass[props.accountColor]}`}
          />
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
        {props.snoozedUntil === undefined ? (
          <time className="shrink-0 text-xs text-muted tabular-nums">
            {formatListDate(message.date)}
          </time>
        ) : (
          <time className="flex shrink-0 items-center gap-1 text-xs text-accent tabular-nums">
            <Clock className="size-3" aria-label="Snoozed until" />
            {formatListDate(props.snoozedUntil)}
          </time>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`min-w-0 flex-1 truncate text-sm ${unread ? "font-medium" : "text-foreground/90"}`}
        >
          {message.subject || "(no subject)"}
        </span>
        {props.folder === undefined ? null : (
          <span className="max-w-32 shrink-0 truncate rounded bg-surface px-1.5 py-px text-[11px] text-muted">
            {props.folder}
          </span>
        )}
        {props.sorting === undefined ? null : <SortingBadge hold={props.sorting} />}
        {props.draft === undefined ? null : <DraftBadge draft={props.draft} />}
        {props.triage === undefined ? null : <TriageBadge triage={props.triage} />}
      </div>
      {message.snippet === "" ? null : (
        <span className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-muted">
          {message.snippet}
        </span>
      )}
    </>
  );
  if (compact)
    return (
      <CompactMessageRow
        message={message}
        selected={props.selected}
        inSearch={props.inSearch ?? false}
        onShowMessage={props.onShowMessage}
        sheet={props.sheet ?? MessageSheet}
        className={rowClass(false)}
        onOpen={props.onOpen}
      >
        {content}
      </CompactMessageRow>
    );
  return (
    <MessageContextMenu
      message={message}
      inSearch={props.inSearch ?? false}
      {...(props.onShowMessage === undefined ? {} : { onOpenMessage: props.onShowMessage })}
      {...(props.menu === undefined ? {} : { menu: props.menu })}
      focusRef={button}
      render={<li className="group flex min-w-0" />}
    >
      <button
        ref={button}
        type="button"
        onClick={props.onOpen}
        aria-current={props.selected ? "true" : undefined}
        className={rowClass(props.onToggleReplyLater !== undefined)}
      >
        {content}
      </button>
      {props.onToggleReplyLater === undefined ? null : (
        <ReplyLaterToggle
          state={props.replyLater ?? "out"}
          selected={props.selected}
          onToggle={props.onToggleReplyLater}
        />
      )}
    </MessageContextMenu>
  );
}

function CompactMessageRow(props: {
  readonly message: MessageSummary;
  readonly selected: boolean;
  readonly inSearch: boolean;
  readonly onShowMessage: (() => void) | undefined;
  readonly sheet: (props: MessageSheetProps) => ReactNode;
  readonly className: string;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const press = useLongPress(() => setSheetOpen(true));
  const Sheet = props.sheet;
  return (
    <li className="group flex min-w-0 touch-callout-none select-none">
      <button
        type="button"
        {...press}
        onClick={props.onOpen}
        aria-current={props.selected ? "true" : undefined}
        className={props.className}
      >
        {props.children}
      </button>
      {sheetOpen ? (
        <Sheet
          message={props.message}
          inSearch={props.inSearch}
          onOpenMessage={props.onShowMessage}
          open
          onOpenChange={setSheetOpen}
        />
      ) : null}
    </li>
  );
}

export const listTitleFor = (
  listView: ListView,
  scope: MessageListScope,
  mailboxes: ReadonlyArray<Mailbox>,
) => {
  switch (listView) {
    case "followUps":
      return "Waiting for reply";
    case "screener":
      return "Screener";
    case "screenedOut":
      return "Screened out";
    case "drafts":
      return "Drafts";
    case "messages":
      break;
  }
  const title =
    scope._tag === "mailbox"
      ? (mailboxes.find((m) => m.id === scope.mailboxId)?.name ?? "Folder")
      : scope._tag === "search"
        ? "Search"
        : scopeTitle(scope);
  return title === "INBOX" ? "Inbox" : title;
};

export function useListTitle() {
  const listView = useAtomValue(listViewAtom);
  const scope = useAtomValue(selectedScopeAtom);
  const mailboxes = AsyncResult.getOrElse(useAtomValue(mailboxesAtom), () => []);
  return listTitleFor(listView, scope, mailboxes);
}

export const waitingText = (count: number) =>
  count === 1 ? "1 reply to write" : `${count} replies to write`;

function AutomationNotice(props: { replyLater: boolean }) {
  const managedOn = useManagedOn();
  return managedOn === null ? <HostAutomationNotice {...props} /> : null;
}

function HostAutomationNotice({ replyLater }: { replyLater: boolean }) {
  const settings = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null);
  const { automationState } = useAutomationState();
  const notice = settings && automationNotice(settings.assistant, automationState, replyLater);
  return notice ? (
    <div role="status" className="shrink-0 border-b border-border bg-warning/10 px-4 py-2 text-xs">
      <SettingsLink className="hover:underline" section="automation">
        {notice} →
      </SettingsLink>
    </div>
  ) : null;
}

export function ReplyLaterStrip(props: { readonly count: number; readonly onFocus: () => void }) {
  if (props.count === 0) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-accent-soft/50 px-4 py-1.5 text-sm">
      <MessageSquareReply className="size-4 shrink-0 text-accent" />
      <span className="min-w-0 flex-1 truncate">{waitingText(props.count)}</span>
      <Button variant="ghost" className="h-7 px-2 text-xs" onClick={props.onFocus}>
        <Crosshair className="size-3.5" /> Focus &amp; Reply
      </Button>
    </div>
  );
}

export const scopeTitle = (
  scope: Exclude<MessageListScope, { readonly _tag: "mailbox" } | SearchScope>,
) => {
  switch (scope._tag) {
    case "allInboxes":
      return DESTINATION_LABELS.imbox;
    case "snoozed":
      return "Snoozed";
    case "destination":
      return DESTINATION_LABELS[scope.destination];
    case "sender":
      return scope.address;
    case "replyLater":
      return "Reply later";
  }
};

export function MessageList(props: {
  readonly onShowFolders: () => void;
  readonly onOpenMessage: () => void;
  readonly onCompose: () => void;
}) {
  const compact = useCompact();
  const [scope, setScope] = useAtom(selectedScopeAtom);
  const [limit, setLimit] = useAtom(listLimitAtom(scopeKey(scope)));
  const showPending = useAtomValue(showPendingAtom(scopeKey(scope)));
  const result = useAtomValue(
    messageListAtom(messageListKey(scope, limit, showPending ? "show" : "hide")),
  );
  const [selectedId, setSelectedId] = useAtom(selectedMessageIdAtom);
  const mailboxes = AsyncResult.getOrElse(useAtomValue(mailboxesAtom), () => []);
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const loadOlder = useAtomSet(loadOlderAtom, { mode: "promiseExit" });
  const triageList = AsyncResult.getOrElse(useAtomValue(triageAtom), () => []);
  const filter = useAtomValue(triageFilterAtom);
  const snoozes = AsyncResult.getOrElse(useAtomValue(snoozesAtom), () => []);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const replyLater = useReplyLater();
  const search = useSearch();
  const origin = useAtomValue(searchOriginAtom);
  const focusRequest = useAtomValue(searchFocusAtom);
  const searchReset = useAtomValue(searchResetAtom);
  const searching = scope._tag === "search" ? scope : null;
  const noSearchText = searching !== null && searchWords(searching.query).length === 0;
  const pileView = scope._tag === "replyLater";
  const drafts = new Map(
    replyLater.entries.map((entry) => [entry.messageId as string, entry.draft]),
  );

  const title = listTitleFor("messages", scope, mailboxes);
  const folders = new Map(mailboxes.map((mailbox) => [mailbox.id as string, folderLabel(mailbox)]));
  const colors = visibleAccountColors(accounts);
  const colorFor = (accountId: Account["id"]) =>
    scope._tag === "mailbox" ? null : (colors.get(accountId) ?? null);

  const list = AsyncResult.getOrElse(result, () => null);
  const inboxView = scope._tag === "allInboxes";
  const snoozeTimes = new Map(
    scope._tag === "snoozed"
      ? snoozes.map((entry) => [entry.messageId as string, entry.until])
      : [],
  );
  const triage = new Map(triageList.map((entry) => [entry.messageId as string, entry]));
  const activeFilter = inboxView ? filter : null;
  const visible = list === null ? [] : visibleMessages(list.messages, scope, filter, triageList);

  const changeSearch = (next: SearchScope) => {
    if (searching !== null && next.query !== searching.query) setLimit(100);
    setScope(next);
  };

  const searchServer = (target: SearchScope) =>
    void loadOlder({ payload: { scope: target }, reactivityKeys: [searchKey] });

  const openFirst = () => {
    const first = visible[0];
    if (first === undefined) return false;
    setSelectedId(first.id);
    props.onOpenMessage();
    return true;
  };

  const more = async () => {
    if (list === null) return;
    if (list.hasMoreLocal || searching !== null) {
      setLimit(limit + 100);
      return;
    }
    setLoadingOlder(true);
    await loadOlder({ payload: { scope }, reactivityKeys: scopeKeys(scope) });
    setLoadingOlder(false);
    setLimit(limit + 100);
  };

  return (
    <>
      {searching !== null ? (
        <SearchBar
          key={searchReset}
          scope={searching}
          places={searchPlaces(accounts, mailboxes, origin)}
          focusRequest={focusRequest}
          updating={result.waiting}
          onChange={changeSearch}
          onSearchServer={searchServer}
          onFirstResult={openFirst}
          onClose={search.close}
          onShowFolders={props.onShowFolders}
        />
      ) : (
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
          <FoldersButton onClick={props.onShowFolders} />
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
            {title}
            {inboxView ? (
              <span
                className="ml-2 text-xs font-normal text-muted"
                title="Mail from Inbox senders across all accounts"
              >
                Across accounts
              </span>
            ) : null}
          </h1>
          {result.waiting ? <span className="text-xs text-muted">Updating…</span> : null}
          <IconButton
            aria-label="New message (c)"
            title="New message (c)"
            className={compact ? "-mr-2" : "-mr-2 md:hidden"}
            onClick={props.onCompose}
          >
            <SquarePen className="size-4" />
          </IconButton>
        </header>
      )}
      {searching === null ? <SortingStatus scope={scope} pending={list?.pending} /> : null}
      {inboxView || pileView ? <AutomationNotice replyLater={pileView} /> : null}
      {inboxView ? (
        <ReplyLaterStrip
          count={waitingEntries(replyLater.entries).length}
          onFocus={replyLater.focus}
        />
      ) : null}
      {pileView ? <ReplyLaterBar /> : null}
      {inboxView && list !== null && list.messages.length > 0 ? (
        <TriageBar messages={list.messages} triage={triage} replyLater={replyLater} />
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {noSearchText ? (
          <SearchHint />
        ) : list === null ? (
          <p className="p-6 text-center text-sm text-muted">
            {AsyncResult.isFailure(result) ? "Could not load messages." : "Loading…"}
          </p>
        ) : visible.length === 0 && searching !== null ? null : visible.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted">
            {accounts.length === 0
              ? "Add an account to see your mail."
              : pileView
                ? "Nothing waiting. Add conversations with l or the reply-later button."
                : activeFilter === null
                  ? "No messages here."
                  : "No loaded messages with this label."}
          </p>
        ) : (
          <ul>
            {visible.map((message) => (
              <MessageRow
                key={message.id}
                message={message}
                selected={message.id === selectedId}
                accountColor={colorFor(message.accountId)}
                triage={triage.get(message.id)}
                snoozedUntil={snoozeTimes.get(message.id)}
                replyLater={rowReplyLater(message.id, replyLater.inPile, triage.get(message.id))}
                draft={pileView ? (drafts.get(message.id) ?? null) : undefined}
                sorting={sortingOf(list.sorting, message.id)}
                folder={searching === null ? undefined : folders.get(message.mailboxId)}
                inSearch={searching !== null}
                onShowMessage={props.onOpenMessage}
                onToggleReplyLater={() => void replyLater.toggle(message.id)}
                onOpen={() => {
                  setSelectedId(message.id);
                  props.onOpenMessage();
                }}
              />
            ))}
          </ul>
        )}
        {list !== null && !noSearchText && (list.hasMoreLocal || list.hasMoreRemote) ? (
          <div className="flex justify-center p-3">
            <Button variant="ghost" onClick={more} disabled={loadingOlder}>
              {searching !== null ? "Show more" : loadingOlder ? "Loading…" : "Load older messages"}
            </Button>
          </div>
        ) : null}
        {searching !== null && list !== null && !noSearchText ? (
          <ServerSearchStatus
            query={searching.query}
            state={list.search}
            empty={visible.length === 0}
            onSearch={() => searchServer(searching)}
          />
        ) : null}
      </div>
    </>
  );
}
