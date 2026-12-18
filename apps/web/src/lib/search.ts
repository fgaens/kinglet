import type {
  Account,
  AccountId,
  Mailbox,
  MailboxId,
  MessageListScope,
  SearchScope,
} from "@kinglet/contracts";
import type { SearchOrigin } from "../state/mail.ts";

export const SEARCH_DEBOUNCE_MS = 250;

export interface SearchPlace {
  readonly value: string;
  readonly label: string;
  readonly accountId: AccountId | null;
  readonly mailboxId: MailboxId | null;
}

export const folderLabel = (mailbox: Mailbox) =>
  mailbox.role === "inbox" ? "Inbox" : mailbox.name;

export const placeValue = (scope: Pick<SearchScope, "accountId" | "mailboxId">) =>
  scope.mailboxId !== null
    ? `mailbox:${scope.mailboxId}`
    : scope.accountId !== null
      ? `account:${scope.accountId}`
      : "all";

export const searchPlaces = (
  accounts: ReadonlyArray<Account>,
  mailboxes: ReadonlyArray<Mailbox>,
  origin: SearchOrigin | null,
): ReadonlyArray<SearchPlace> => {
  const all: SearchPlace = { value: "all", label: "All mail", accountId: null, mailboxId: null };
  const perAccount =
    accounts.length > 1
      ? accounts.map((account): SearchPlace => ({
          value: placeValue({ accountId: account.id, mailboxId: null }),
          label: account.email,
          accountId: account.id,
          mailboxId: null,
        }))
      : [];
  const originScope = origin?.listView === "messages" ? origin.scope : null;
  const folder =
    originScope?._tag === "mailbox"
      ? mailboxes.find((mailbox) => mailbox.id === originScope.mailboxId)
      : undefined;
  const folderPlace: ReadonlyArray<SearchPlace> =
    folder === undefined
      ? []
      : [
          {
            value: placeValue({ accountId: folder.accountId, mailboxId: folder.id }),
            label: folderLabel(folder),
            accountId: folder.accountId,
            mailboxId: folder.id,
          },
        ];
  return [all, ...perAccount, ...folderPlace];
};

export const searchExit = (
  origin: SearchOrigin | null,
  mailboxes: ReadonlyArray<Mailbox>,
): SearchOrigin => {
  const inboxes: SearchOrigin = {
    scope: { _tag: "allInboxes" },
    listView: "messages",
    messageId: null,
  };
  if (origin === null) return inboxes;
  const scope: MessageListScope = origin.scope;
  if (scope._tag === "search") return { ...origin, scope: inboxes.scope };
  if (scope._tag === "mailbox" && !mailboxes.some((mailbox) => mailbox.id === scope.mailboxId)) {
    return inboxes;
  }
  return origin;
};

export const originForSearch = <A>(active: boolean, existing: A | null, here: A): A | null =>
  active ? existing : here;
