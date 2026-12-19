import type {
  AccountId,
  DraftId,
  DraftSaveInput,
  MailEvent,
  MessageId,
  MessageListScope,
  MessageSummary,
  PendingMode,
  ReplyHeaders,
  SearchScope,
  TriageCategory,
} from "@kinglet/contracts";
import { Effect } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";
import { subscribe } from "../rpc/subscribe.ts";

export const senderViewsKey = "messages:senderViews";
export const searchKey = "messages:search";

export const scopeKey = (scope: MessageListScope) => {
  switch (scope._tag) {
    case "mailbox":
      return `messages:${scope.mailboxId}`;
    case "destination":
      return `messages:${scope.destination}`;
    case "sender":
      return `messages:sender:${scope.address}`;
    case "allInboxes":
    case "snoozed":
    case "replyLater":
      return `messages:${scope._tag}`;
    case "search":
      return searchKey;
  }
};

export const scopeKeys = (scope: MessageListScope) =>
  scope._tag === "mailbox" ||
  scope._tag === "snoozed" ||
  scope._tag === "replyLater" ||
  scope._tag === "search"
    ? [scopeKey(scope)]
    : [scopeKey(scope), senderViewsKey];

export const accountsAtom = KingletClient.query("accounts.list", undefined, {
  reactivityKeys: ["accounts"],
});

export const setSignatureAtom = KingletClient.mutation("accounts.setSignature");
export const setColorAtom = KingletClient.mutation("accounts.setColor");

export const mailboxesAtom = KingletClient.query("mailboxes.list", undefined, {
  reactivityKeys: ["mailboxes"],
});

export const selectedScopeAtom = Atom.make<MessageListScope>({ _tag: "allInboxes" }).pipe(
  Atom.keepAlive,
);

export const selectedMessageIdAtom = Atom.make<MessageId | null>(null).pipe(Atom.keepAlive);

export type ListView = "messages" | "followUps" | "screener" | "screenedOut" | "drafts";

export interface SearchOrigin {
  readonly scope: MessageListScope;
  readonly listView: ListView;
  readonly messageId: MessageId | null;
}

export const searchOriginAtom = Atom.make<SearchOrigin | null>(null).pipe(Atom.keepAlive);

export const searchFocusAtom = Atom.make(0).pipe(Atom.keepAlive);

export const searchResetAtom = Atom.make(0).pipe(Atom.keepAlive);

export const emptySearch = (): SearchScope => ({
  _tag: "search",
  query: "",
  accountId: null,
  mailboxId: null,
  unread: false,
  attachments: false,
});

export const listLimitAtom = Atom.family((_key: string) => Atom.make(100));

export const showPendingAtom = Atom.family((_key: string) => Atom.make(false).pipe(Atom.keepAlive));

const openedKeys = new Set<string>();

const SHOW_SUFFIX = "|show";

export const parseMessageListKey = (key: string) => {
  const show = key.endsWith(SHOW_SUFFIX);
  const rest = show ? key.slice(0, -SHOW_SUFFIX.length) : key;
  const at = rest.lastIndexOf("|");
  return {
    scope: JSON.parse(rest.slice(0, at)) as MessageListScope,
    limit: Number(rest.slice(at + 1)),
    ...(show ? { pending: "show" as const } : {}),
  };
};

export const messageListAtom = Atom.family((key: string) => {
  const input = parseMessageListKey(key);
  for (const opened of scopeKeys(input.scope)) openedKeys.add(opened);
  return KingletClient.query("messages.list", input, { reactivityKeys: scopeKeys(input.scope) });
});

export const unsubscribeAtom = KingletClient.mutation("messages.unsubscribe");

export const messageListKey = (scope: MessageListScope, limit: number, pending?: PendingMode) =>
  `${JSON.stringify(scope)}|${limit}${pending === "show" ? SHOW_SUFFIX : ""}`;

export const locateMessageAtom = KingletClient.mutation("messages.locate");

export const messageDetailAtom = Atom.family((messageId: MessageId) => {
  openedKeys.add(`message:${messageId}`);
  return KingletClient.query(
    "messages.get",
    { messageId },
    { reactivityKeys: [`message:${messageId}`] },
  );
});

export const selectedDetailAtom = Atom.make((get) => {
  const messageId = get(selectedMessageIdAtom);
  return messageId === null ? null : get(messageDetailAtom(messageId));
});

const messageKeys = [
  "messages:allInboxes",
  "messages:snoozed",
  "messages:replyLater",
  searchKey,
  "replyLater",
  senderViewsKey,
  "snoozes",
  "muted",
  "watched",
  "triage",
  "screener",
  "senders",
];

export const keysFor = (event: MailEvent): ReadonlyArray<string> => {
  switch (event._tag) {
    case "AccountsChanged":
      return ["accounts"];
    case "MailboxesChanged":
      return ["mailboxes"];
    case "MessagesChanged":
      return [...event.mailboxIds.map((id) => `messages:${id}`), ...messageKeys];
    case "DeliveryChanged":
      return [
        ...[...openedKeys].filter((key) => key.startsWith("messages:")),
        ...messageKeys,
        "mailboxes",
      ];
    case "SearchChanged":
      return [searchKey];
    case "TriageChanged":
      return ["triage"];
    case "FollowUpsChanged":
      return ["followUps"];
    case "ScreenerChanged":
      return [
        "screener",
        "senders",
        "mailboxes",
        "messages:allInboxes",
        senderViewsKey,
        "replyLater",
        "messages:replyLater",
      ];
    case "SendersChanged":
      return ["screener", "senders", "messages:allInboxes", senderViewsKey];
    case "ReplyLaterChanged":
      return ["replyLater", "messages:replyLater"];
    case "WatchedChanged":
      return ["watched"];
    case "DraftsChanged":
      return ["drafts", `draft:${event.id}`];
  }
};

const sharedKeys = [
  "accounts",
  "mailboxes",
  "messages:allInboxes",
  "messages:snoozed",
  "messages:replyLater",
  searchKey,
  "replyLater",
  senderViewsKey,
  "snoozes",
  "muted",
  "watched",
  "triage",
  "screener",
  "senders",
  "followUps",
  "drafts",
];

export const mailEventsAtom = KingletClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* KingletClient;
      yield* subscribe(
        client("mail.events", undefined),
        (event) => Reactivity.invalidate(keysFor(event)),
        () => [...sharedKeys, ...openedKeys],
      );
    }),
  )
  .pipe(Atom.keepAlive);

export const reloadMailAtom = KingletClient.runtime.fn(() =>
  Reactivity.invalidate([...sharedKeys, ...openedKeys]),
);

export const openMailboxAtom = KingletClient.mutation("mailboxes.open");
export const loadOlderAtom = KingletClient.mutation("messages.loadOlder");
export const addAccountAtom = KingletClient.mutation("accounts.addImap");
export const discoverAccountAtom = KingletClient.mutation("accounts.discover");
export const removeAccountAtom = KingletClient.mutation("accounts.remove");
export const syncNowAtom = KingletClient.mutation("accounts.syncNow");
export const oauthProvidersAtom = KingletClient.query("oauth.providers", undefined, {
  reactivityKeys: ["oauthProviders"],
});
export const setGoogleClientAtom = KingletClient.mutation("oauth.setGoogleClient");
export const clearGoogleClientAtom = KingletClient.mutation("oauth.clearGoogleClient");
export const startOAuthAtom = KingletClient.mutation("oauth.start");
export const finishOAuthAtom = KingletClient.mutation("oauth.finish");
export const cancelOAuthAtom = KingletClient.mutation("oauth.cancel");
export const sendMailAtom = KingletClient.mutation("mail.send");
export const setFlagsAtom = KingletClient.mutation("messages.setFlags");
export const moveMessagesAtom = KingletClient.mutation("messages.move");
export const deleteMessagesAtom = KingletClient.mutation("messages.delete");
export const peekMessageAtom = KingletClient.mutation("messages.get");
export const markAllReadAtom = KingletClient.mutation("messages.markAllRead");

export interface ComposeState {
  readonly draftId?: DraftId | null;
  readonly accountId: AccountId;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly text: string;
  readonly replyToMessageId: MessageId | null;
  readonly replyHeaders?: ReplyHeaders;
  readonly followUpDays?: number | null;
}

export const draftsAtom = KingletClient.query("drafts.list", undefined, {
  reactivityKeys: ["drafts", "accounts"],
});

export const draftAtom = Atom.family((id: DraftId) => {
  openedKeys.add(`draft:${id}`);
  return KingletClient.query("drafts.get", { id }, { reactivityKeys: [`draft:${id}`] });
});

export const getDraftAtom = KingletClient.mutation("drafts.get");

export const saveDraftAtom = Atom.family((_id: DraftId) =>
  KingletClient.runtime.fn((input: DraftSaveInput) =>
    Effect.gen(function* () {
      const client = yield* KingletClient;
      return yield* client("drafts.save", input);
    }),
  ),
);

export const sendDraftAtom = Atom.family((_id: DraftId) =>
  KingletClient.runtime.fn((input: DraftSaveInput) =>
    Effect.gen(function* () {
      const client = yield* KingletClient;
      return yield* client("drafts.send", input);
    }),
  ),
);

export const deleteDraftAtom = Atom.family((_id: DraftId) =>
  KingletClient.runtime.fn((id: DraftId) =>
    Effect.gen(function* () {
      const client = yield* KingletClient;
      return yield* client("drafts.discard", { id });
    }),
  ),
);

export const composeAtom = Atom.make<ComposeState | null>(null).pipe(Atom.keepAlive);

export const pendingDeleteAtom = Atom.make<MessageSummary | null>(null).pipe(Atom.keepAlive);

export const noticeAtom = Atom.make<{ readonly id: number; readonly text: string } | null>(
  null,
).pipe(Atom.keepAlive);

export const triageAtom = KingletClient.query("triage.list", undefined, {
  reactivityKeys: ["triage"],
});

export const runTriageAtom = KingletClient.mutation("triage.run");

export const triageFilterAtom = Atom.make<TriageCategory | null>(null).pipe(Atom.keepAlive);

export const snoozesAtom = KingletClient.query("snooze.list", undefined, {
  reactivityKeys: ["snoozes"],
});

export const snoozeAtom = KingletClient.mutation("messages.snooze");
export const unsnoozeAtom = KingletClient.mutation("messages.unsnooze");
export const snoozeMenuOpenAtom = Atom.make(false).pipe(Atom.keepAlive);
export const moveSenderMenuOpenAtom = Atom.make(false).pipe(Atom.keepAlive);

export const followUpsAtom = KingletClient.query("followUps.list", undefined, {
  reactivityKeys: ["followUps"],
});

export const dismissFollowUpAtom = KingletClient.mutation("followUps.dismiss");

export const listViewAtom = Atom.make<ListView>("messages").pipe(Atom.keepAlive);

export const mutedAtom = KingletClient.query("conversations.muted", undefined, {
  reactivityKeys: ["muted"],
});

export const muteAtom = KingletClient.mutation("conversations.mute");
export const unmuteAtom = KingletClient.mutation("conversations.unmute");

export const watchedAtom = KingletClient.query("conversations.watched", undefined, {
  reactivityKeys: ["watched"],
});

export const watchAtom = KingletClient.mutation("conversations.watch");
export const unwatchAtom = KingletClient.mutation("conversations.unwatch");
export const notifyMenuOpenAtom = Atom.make(false).pipe(Atom.keepAlive);
