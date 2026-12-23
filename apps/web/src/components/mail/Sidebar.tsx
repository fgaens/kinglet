import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  Account,
  AccountColor,
  Mailbox,
  MailboxRole,
  MessageListScope,
} from "@kinglet/contracts";
import { AsyncResult } from "effect/reactivity";
import {
  Archive,
  CircleAlert,
  Clock,
  Hourglass,
  File,
  FilePen,
  Folder,
  Inbox,
  MessageSquareReply,
  Newspaper,
  Plus,
  SquarePen,
  Receipt,
  RefreshCw,
  Send,
  ShieldAlert,
  Star,
  UserCheck,
  UserX,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useOAuthSignIn } from "../../hooks/useOAuthSignIn.ts";
import { useSearch } from "../../hooks/useSearch.ts";
import { accountColorClass, visibleAccountColors } from "../../lib/accountColors.ts";
import {
  accountsAtom,
  draftsAtom,
  mailboxesAtom,
  selectedMessageIdAtom,
  followUpsAtom,
  listViewAtom,
  selectedScopeAtom,
  snoozesAtom,
  syncNowAtom,
} from "../../state/mail.ts";
import { replyLaterAtom, waitingEntries } from "../../state/replyLater.ts";
import { screenerSummaryAtom } from "../../state/screener.ts";
import { destinationSummaryAtom } from "../../state/senders.ts";
import { settingsAtom } from "../../state/settings.ts";
import { LazyAddAccountDialog } from "../shell/LazyParts.tsx";
import { Button, IconButton } from "../ui/Button.tsx";
import { ProviderIcon } from "./ProviderIcon.tsx";
import { SearchField } from "./SearchBar.tsx";
import { useSelectScope } from "../../hooks/useSelectScope.ts";

const roleIcons: Record<MailboxRole, LucideIcon> = {
  inbox: Inbox,
  sent: Send,
  drafts: File,
  trash: Trash2,
  junk: ShieldAlert,
  archive: Archive,
  all: Archive,
  flagged: Star,
  other: Folder,
};

export const sameScope = (a: MessageListScope, b: MessageListScope) => {
  switch (a._tag) {
    case "mailbox":
      return b._tag === "mailbox" && a.mailboxId === b.mailboxId;
    case "destination":
      return b._tag === "destination" && a.destination === b.destination;
    case "sender":
      return b._tag === "sender" && a.address === b.address;
    case "search":
      return (
        b._tag === "search" &&
        a.query === b.query &&
        a.accountId === b.accountId &&
        a.mailboxId === b.mailboxId &&
        a.unread === b.unread &&
        a.attachments === b.attachments
      );
    case "allInboxes":
    case "snoozed":
    case "replyLater":
      return a._tag === b._tag;
  }
};

function NavItem(props: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly count?: number | undefined;
  readonly due?: boolean;
  readonly active: boolean;
  readonly onClick: () => void;
}) {
  const Icon = props.icon;
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-current={props.active ? "page" : undefined}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm compact:min-h-11 ${
        props.active ? "bg-accent-soft font-medium" : "hover:bg-surface-raised"
      }`}
    >
      <Icon className="size-4 shrink-0 text-muted" />
      <span className="min-w-0 flex-1 truncate">{props.label}</span>
      {props.count !== undefined && props.count > 0 ? (
        <span className="text-xs font-medium text-muted tabular-nums">
          {props.count}
          {props.due ? " due" : ""}
        </span>
      ) : null}
    </button>
  );
}

function SignInAgain(props: { readonly account: Account }) {
  const { signIn, abort, pending } = useOAuthSignIn();
  const [error, setError] = useState<string | null>(null);
  const auth = props.account.auth;
  if (auth._tag !== "oauth") return null;
  const start = async () => {
    setError(null);
    const outcome = await signIn({
      provider: auth.provider,
      displayName: props.account.displayName,
      accountId: props.account.id,
    });
    if (outcome._tag === "failure") setError(outcome.message);
  };
  return (
    <div className="flex flex-col gap-1 px-2 pb-1">
      {pending ? (
        <Button className="h-7 self-start text-xs" onClick={abort}>
          Waiting for your browser… Cancel
        </Button>
      ) : (
        <Button variant="primary" className="h-7 self-start text-xs" onClick={() => void start()}>
          Sign in again
        </Button>
      )}
      {error === null ? null : <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}

function AccountSection(props: {
  readonly account: Account;
  readonly color: AccountColor | null;
  readonly mailboxes: ReadonlyArray<Mailbox>;
  readonly onSelect: (scope: MessageListScope) => void;
}) {
  const scope = useAtomValue(selectedScopeAtom);
  const listView = useAtomValue(listViewAtom);
  const syncNow = useAtomSet(syncNowAtom);
  const status = props.account.syncStatus;
  return (
    <section className="mt-2">
      <div className="group flex items-center gap-1.5 px-2 pb-1">
        {props.color === null ? null : (
          <span className={`h-3.5 w-1 shrink-0 rounded-full ${accountColorClass[props.color]}`} />
        )}
        <ProviderIcon preset={props.account.preset} size="sm" />
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold tracking-wide text-muted uppercase">
          {props.account.email}
        </h2>
        {status._tag === "error" ? (
          <span title={status.message} className="text-danger">
            <CircleAlert className="size-3.5" />
          </span>
        ) : null}
        <IconButton
          aria-label={`Refresh ${props.account.email}`}
          className="size-6"
          onClick={() => syncNow({ payload: { accountId: props.account.id } })}
        >
          <RefreshCw className={`size-3.5 ${status._tag === "syncing" ? "animate-spin" : ""}`} />
        </IconButton>
      </div>
      {status._tag === "error" ? (
        <p className="px-2 pb-1 text-xs text-danger">{status.message}</p>
      ) : null}
      {status._tag === "error" && status.signInRequired === true ? (
        <SignInAgain account={props.account} />
      ) : null}
      {props.mailboxes.map((mailbox) => (
        <NavItem
          key={mailbox.id}
          icon={roleIcons[mailbox.role]}
          label={mailbox.role === "inbox" ? "Inbox" : mailbox.name}
          count={mailbox.role === "sent" || mailbox.role === "trash" ? undefined : mailbox.unread}
          active={
            listView === "messages" && sameScope(scope, { _tag: "mailbox", mailboxId: mailbox.id })
          }
          onClick={() => props.onSelect({ _tag: "mailbox", mailboxId: mailbox.id })}
        />
      ))}
    </section>
  );
}

function GroupHeading({ label }: { label: string }) {
  return (
    <h2 className="mt-4 mb-1 px-2 text-[11px] font-semibold tracking-wider text-muted uppercase">
      {label}
    </h2>
  );
}

export function Sidebar(props: {
  readonly onNavigate: () => void;
  readonly onCompose: () => void;
}) {
  const accounts = useAtomValue(accountsAtom);
  const mailboxes = useAtomValue(mailboxesAtom);
  const scope = useAtomValue(selectedScopeAtom);
  const setSelectedMessage = useAtomSet(selectedMessageIdAtom);
  const selectScope = useSelectScope();
  const [adding, setAdding] = useState(false);
  const search = useSearch();
  const snoozed = AsyncResult.getOrElse(useAtomValue(snoozesAtom), () => []).length;
  const due = AsyncResult.getOrElse(useAtomValue(followUpsAtom), () => []).filter(
    (followUp) => followUp.due,
  ).length;
  const drafts = AsyncResult.getOrElse(useAtomValue(draftsAtom), () => []).length;
  const [listView, setListView] = useAtom(listViewAtom);
  const showingMessages = listView === "messages";
  const screenerOn = AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null)?.screener
    .enabled;
  const screenerSummary = AsyncResult.getOrElse(useAtomValue(screenerSummaryAtom), () => null);
  useEffect(() => {
    if (screenerOn === false && (listView === "screener" || listView === "screenedOut")) {
      setListView("messages");
    }
  }, [screenerOn, listView, setListView]);

  const accountList = AsyncResult.getOrElse(accounts, () => []);
  const colors = visibleAccountColors(accountList);
  const mailboxList = AsyncResult.getOrElse(mailboxes, () => []);
  const destinations = AsyncResult.getOrElse(useAtomValue(destinationSummaryAtom), () => null);
  const replyLater = waitingEntries(
    AsyncResult.getOrElse(useAtomValue(replyLaterAtom), () => []),
  ).length;

  const select = (next: MessageListScope) => {
    selectScope(next);
    props.onNavigate();
  };

  return (
    <nav className="px-2 pb-4">
      <Button
        variant="primary"
        className="mb-2 w-full"
        onClick={props.onCompose}
        title="New message (c)"
      >
        <SquarePen className="size-4" />
        New message
      </Button>
      <SearchField
        active={search.active}
        onOpen={() => {
          search.open();
          props.onNavigate();
        }}
      />
      <GroupHeading label="Mail" />
      <NavItem
        icon={Inbox}
        label="Inbox"
        count={destinations?.imbox.unread}
        active={showingMessages && scope._tag === "allInboxes"}
        onClick={() => select({ _tag: "allInboxes" })}
      />
      <NavItem
        icon={Newspaper}
        label="The Feed"
        count={destinations?.feed.unread}
        active={showingMessages && sameScope(scope, { _tag: "destination", destination: "feed" })}
        onClick={() => select({ _tag: "destination", destination: "feed" })}
      />
      <NavItem
        icon={Receipt}
        label="Paper Trail"
        count={destinations?.paperTrail.unread}
        active={
          showingMessages && sameScope(scope, { _tag: "destination", destination: "paperTrail" })
        }
        onClick={() => select({ _tag: "destination", destination: "paperTrail" })}
      />
      <GroupHeading label="Follow-up" />
      <NavItem
        icon={MessageSquareReply}
        label="Reply later"
        count={replyLater}
        active={showingMessages && scope._tag === "replyLater"}
        onClick={() => select({ _tag: "replyLater" })}
      />
      <NavItem
        icon={Clock}
        label="Snoozed"
        count={snoozed}
        active={showingMessages && scope._tag === "snoozed"}
        onClick={() => select({ _tag: "snoozed" })}
      />
      <NavItem
        icon={Hourglass}
        label="Waiting for reply"
        due
        count={due}
        active={listView === "followUps"}
        onClick={() => {
          setListView("followUps");
          setSelectedMessage(null);
          props.onNavigate();
        }}
      />
      <NavItem
        icon={FilePen}
        label="Drafts"
        count={drafts}
        active={listView === "drafts"}
        onClick={() => {
          setListView("drafts");
          setSelectedMessage(null);
          props.onNavigate();
        }}
      />
      {screenerOn === true ? (
        <>
          <GroupHeading label="Screening" />
          <NavItem
            icon={UserCheck}
            label="Screener"
            count={screenerSummary?.pending}
            active={listView === "screener"}
            onClick={() => {
              setListView("screener");
              setSelectedMessage(null);
              props.onNavigate();
            }}
          />
          <NavItem
            icon={UserX}
            label="Screened out"
            active={listView === "screenedOut"}
            onClick={() => {
              setListView("screenedOut");
              setSelectedMessage(null);
              props.onNavigate();
            }}
          />
        </>
      ) : null}
      <GroupHeading label="Accounts" />
      {accountList.map((account) => (
        <AccountSection
          key={account.id}
          account={account}
          color={colors.get(account.id) ?? null}
          mailboxes={mailboxList.filter((mailbox) => mailbox.accountId === account.id)}
          onSelect={select}
        />
      ))}
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="mt-4 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted hover:bg-surface-raised hover:text-foreground"
      >
        <Plus className="size-4" /> Add account
      </button>
      <LazyAddAccountDialog open={adding} onOpenChange={setAdding} />
    </nav>
  );
}
