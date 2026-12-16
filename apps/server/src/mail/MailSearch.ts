import {
  canSearchServer,
  searchWords,
  type AccountId,
  type MailboxId,
  type MessageId,
  type MessageListResult,
  type SearchScope,
  type ServerSearchFailure,
  type ServerSearchState,
} from "@kinglet/contracts";
import { Context, Duration, Effect, FiberMap, Layer, Option } from "effect";
import { MailEvents } from "./MailEvents.ts";
import { MailProviderError, type MailConnection } from "./MailProvider.ts";
import { MailStore, sortMailboxes, type StoredMailbox } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";

export const SEARCH_STEP = 100;
export const REMEMBERED_SEARCHES = 20;
export const SEARCH_TIMEOUT = "60 seconds";

interface AccountProgress {
  readonly folders: Map<MailboxId, ReadonlyArray<number>>;
  failure: string | null;
}

interface ServerSearch {
  readonly key: string;
  readonly scope: SearchScope;
  readonly words: ReadonlyArray<string>;
  readonly found: Set<MessageId>;
  readonly accounts: Map<AccountId, AccountProgress>;
  running: boolean;
}

type Mode = "fresh" | "retry" | "more";

export const searchKey = (scope: SearchScope) =>
  JSON.stringify([
    searchWords(scope.query).map((word) => word.toLowerCase()),
    scope.accountId,
    scope.mailboxId,
    scope.unread,
  ]);

export const searchedFolders = (
  mailboxes: ReadonlyArray<StoredMailbox>,
  mailboxId: MailboxId | null,
) => {
  if (mailboxId !== null) return mailboxes.filter((mailbox) => mailbox.id === mailboxId);
  const chosen = mailboxes.some((mailbox) => mailbox.role === "all")
    ? mailboxes.filter((mailbox) => mailbox.role === "inbox" || mailbox.role === "all")
    : mailboxes.filter(
        (mailbox) =>
          mailbox.role !== "trash" && mailbox.role !== "junk" && mailbox.role !== "flagged",
      );
  return sortMailboxes(chosen);
};

const hasMore = (search: ServerSearch) =>
  [...search.accounts.values()].some((progress) =>
    [...progress.folders.values()].some((pending) => pending.length > 0),
  );

const hasFailures = (search: ServerSearch) =>
  [...search.accounts.values()].some((progress) => progress.failure !== null);

const timedOut = (timeout: Duration.Input) =>
  new MailProviderError({
    reason: "unreachable",
    message: `Searching took longer than ${Duration.toMillis(timeout) / 1000} seconds`,
  });

const make = (options: { readonly timeout: Duration.Input }) =>
  Effect.gen(function* () {
    const store = yield* MailStore;
    const sync = yield* MailSync;
    const events = yield* MailEvents;
    const runs = yield* FiberMap.make<string>();
    const searches = new Map<string, ServerSearch>();

    const remember = (search: ServerSearch) =>
      Effect.gen(function* () {
        searches.delete(search.key);
        searches.set(search.key, search);
        for (const key of [...searches.keys()].slice(
          0,
          Math.max(searches.size - REMEMBERED_SEARCHES, 0),
        )) {
          searches.delete(key);
          yield* FiberMap.remove(runs, key);
        }
      });

    const changed = (accountId: AccountId, mailboxId: MailboxId, rows: boolean) =>
      Effect.gen(function* () {
        if (rows)
          yield* events.publish({ _tag: "MessagesChanged", accountId, mailboxIds: [mailboxId] });
        yield* events.publish({ _tag: "SearchChanged" });
      });

    const matchingIds = (
      search: ServerSearch,
      mailbox: StoredMailbox,
      ids: ReadonlyArray<MessageId>,
      unread: boolean,
    ) =>
      ids.length === 0
        ? Effect.succeed(new Set<MessageId>())
        : store
            .searchMessages({
              query: search.scope.query,
              mailboxId: mailbox.id,
              unreadOnly: unread,
              onlyIds: ids,
              limit: ids.length,
            })
            .pipe(Effect.map((rows) => new Set(rows.map((row) => row.summary.id))));

    const refreshFound = Effect.fnUntraced(function* (
      search: ServerSearch,
      connection: MailConnection,
      mailbox: StoredMailbox,
    ) {
      const found = yield* store.foundIn(mailbox.id);
      const matching = yield* matchingIds(
        search,
        mailbox,
        found.map((message) => message.summary.id),
        false,
      );
      const stale = found.filter((message) => matching.has(message.summary.id));
      if (stale.length === 0) return false;
      const headers = yield* connection.fetchHeaders(
        mailbox.path,
        stale.map((message) => message.uid),
        mailbox.uidValidity,
      );
      yield* store.storeFound(mailbox.accountId, mailbox.id, headers);
      const present = new Set(headers.map((header) => header.uid));
      yield* store.deleteMessages(
        stale.filter((message) => !present.has(message.uid)).map((message) => message.summary.id),
      );
      return true;
    });

    const takeStep = Effect.fnUntraced(function* (
      search: ServerSearch,
      connection: MailConnection,
      mailbox: StoredMailbox,
      pending: ReadonlyArray<number>,
    ) {
      const picked: Array<number> = [];
      let rest = pending;
      while (picked.length < SEARCH_STEP && rest.length > 0) {
        const batch = rest.slice(-SEARCH_STEP);
        rest = rest.slice(0, rest.length - batch.length);
        const rows = yield* store.messagesAt(mailbox.id, batch);
        const matching = yield* matchingIds(
          search,
          mailbox,
          rows.map((row) => row.summary.id),
          search.scope.unread,
        );
        const listed = new Set(
          rows
            .filter((row) => search.found.has(row.summary.id) || matching.has(row.summary.id))
            .map((row) => row.uid),
        );
        const fresh = batch.filter((uid) => !listed.has(uid));
        const room = SEARCH_STEP - picked.length;
        picked.push(...fresh.slice(-room));
        if (fresh.length > room) rest = [...rest, ...fresh.slice(0, fresh.length - room)];
      }
      const stored = new Set((yield* store.messagesAt(mailbox.id, picked)).map((row) => row.uid));
      const missing = picked.filter((uid) => !stored.has(uid));
      const headers =
        missing.length === 0
          ? []
          : yield* connection.fetchHeaders(mailbox.path, missing, mailbox.uidValidity);
      if (headers.length > 0) yield* store.storeFound(mailbox.accountId, mailbox.id, headers);
      for (const row of yield* store.messagesAt(mailbox.id, picked)) {
        search.found.add(row.summary.id);
      }
      return { rest, stored: headers.length > 0, added: picked.length > 0 };
    });

    const folderStep = Effect.fnUntraced(function* (
      search: ServerSearch,
      progress: AccountProgress,
      connection: MailConnection,
      initial: StoredMailbox,
    ) {
      const earlier = progress.folders.get(initial.id);
      let mailbox = initial;
      let rows = false;
      let pending = earlier ?? [];
      if (earlier === undefined) {
        const state = yield* connection.folderState(mailbox.path);
        if (mailbox.uidValidity !== state.uidValidity) {
          if (mailbox.uidValidity !== null) {
            yield* store.clearMessages(mailbox.id);
            rows = true;
            if (mailbox.synced) yield* sync.trigger(mailbox.accountId);
          }
          yield* store.setUidValidity(mailbox.id, state.uidValidity);
          mailbox = { ...mailbox, uidValidity: state.uidValidity };
        }
        if (yield* refreshFound(search, connection, mailbox)) rows = true;
        pending = yield* connection.search(mailbox.path, search.words, search.scope.unread);
      }
      const step = yield* takeStep(search, connection, mailbox, pending);
      progress.folders.set(mailbox.id, step.rest);
      if (rows || step.stored || step.added) {
        yield* changed(mailbox.accountId, mailbox.id, rows || step.stored);
      }
    });

    const searchAccount = Effect.fnUntraced(function* (
      search: ServerSearch,
      accountId: AccountId,
      mode: Mode,
    ) {
      const progress = search.accounts.get(accountId) ?? { folders: new Map(), failure: null };
      search.accounts.set(accountId, progress);
      progress.failure = null;
      const folders = searchedFolders(
        yield* store.listMailboxes(accountId),
        search.scope.mailboxId,
      );
      const work = folders.filter((mailbox) =>
        mode === "more"
          ? (progress.folders.get(mailbox.id)?.length ?? 0) > 0
          : !progress.folders.has(mailbox.id),
      );
      if (work.length === 0) return;
      yield* sync
        .withTarget(accountId, ({ adapter, target }) =>
          Effect.scoped(
            adapter.connect(target).pipe(
              Effect.flatMap((connection) =>
                Effect.forEach(
                  work,
                  (mailbox) =>
                    folderStep(search, progress, connection, mailbox).pipe(
                      Effect.tapError(() =>
                        Effect.sync(() => {
                          progress.folders.delete(mailbox.id);
                        }),
                      ),
                    ),
                  { discard: true },
                ),
              ),
            ),
          ),
        )
        .pipe(
          Effect.timeoutOrElse({
            duration: options.timeout,
            orElse: () => Effect.fail(timedOut(options.timeout)),
          }),
          Effect.catch((error) =>
            Effect.sync(() => {
              progress.failure = error.message;
            }),
          ),
          Effect.catchDefect((defect) =>
            Effect.logError("Mail search failed", defect).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  progress.failure = "The search failed unexpectedly";
                }),
              ),
            ),
          ),
        );
    });

    const accountsFor = Effect.fnUntraced(function* (search: ServerSearch, mode: Mode) {
      if (mode === "retry") {
        return [...search.accounts]
          .filter(([, progress]) => progress.failure !== null)
          .map(([accountId]) => accountId);
      }
      if (mode === "more") return [...search.accounts.keys()];
      const { accountId, mailboxId } = search.scope;
      if (mailboxId !== null) {
        const mailbox = yield* store.getMailbox(mailboxId);
        return Option.isSome(mailbox) ? [mailbox.value.accountId] : [];
      }
      if (accountId !== null) return [accountId];
      return (yield* store.listAccounts).map((account) => account.id);
    });

    const run = Effect.fn("MailSearch.run")(function* (scope: SearchScope) {
      if (!canSearchServer(scope.query)) return;
      const key = searchKey(scope);
      const earlier = searches.get(key);
      if (earlier?.running === true) return;
      const mode: Mode =
        earlier === undefined
          ? "fresh"
          : hasFailures(earlier)
            ? "retry"
            : hasMore(earlier)
              ? "more"
              : "fresh";
      const search: ServerSearch =
        mode === "fresh" || earlier === undefined
          ? {
              key,
              scope,
              words: searchWords(scope.query),
              found: new Set(),
              accounts: new Map(),
              running: false,
            }
          : earlier;
      yield* remember(search);
      const accountIds = yield* accountsFor(search, mode);
      search.running = true;
      yield* events.publish({ _tag: "SearchChanged" });
      yield* FiberMap.run(
        runs,
        key,
        Effect.forEach(accountIds, (accountId) => searchAccount(search, accountId, mode), {
          concurrency: "unbounded",
          discard: true,
        }).pipe(
          Effect.ensuring(
            Effect.suspend(() => {
              search.running = false;
              return events.publish({ _tag: "SearchChanged" });
            }),
          ),
        ),
      );
    });

    const failures = Effect.fnUntraced(function* (search: ServerSearch) {
      const accounts = yield* store.listAccounts;
      return [...search.accounts].flatMap(([accountId, progress]): Array<ServerSearchFailure> => {
        const account = accounts.find((entry) => entry.id === accountId);
        return account === undefined || progress.failure === null
          ? []
          : [{ accountId, email: account.email, message: progress.failure }];
      });
    });

    const state = Effect.fnUntraced(function* (search: ServerSearch | undefined) {
      if (search === undefined) {
        const none: ServerSearchState = { status: "none", hasMore: false, failed: [] };
        return none;
      }
      const current: ServerSearchState = {
        status: search.running ? "running" : "done",
        hasMore: hasMore(search),
        failed: yield* failures(search),
      };
      return current;
    });

    const list = Effect.fn("MailSearch.list")(function* (scope: SearchScope, limit: number) {
      const search = searches.get(searchKey(scope));
      const current = yield* state(search);
      if (searchWords(scope.query).length === 0) {
        const empty: MessageListResult = {
          messages: [],
          hasMoreLocal: false,
          hasMoreRemote: false,
          search: current,
        };
        return empty;
      }
      const rows = yield* store.searchMessages({
        query: scope.query,
        accountId: scope.accountId ?? undefined,
        mailboxId: scope.mailboxId ?? undefined,
        skipTrashAndJunk: scope.mailboxId === null,
        unreadOnly: scope.unread,
        attachmentsOnly: scope.attachments,
        alsoIds: search === undefined ? [] : [...search.found],
        oncePerMessage: true,
        limit: limit + 1,
      });
      const result: MessageListResult = {
        messages: rows.slice(0, limit).map((row) => row.summary),
        hasMoreLocal: rows.length > limit,
        hasMoreRemote: false,
        search: current,
      };
      return result;
    });

    return { run, list };
  });

export class MailSearch extends Context.Service<
  MailSearch,
  Effect.Success<ReturnType<typeof make>>
>()("kinglet/mail/MailSearch") {
  static readonly layerWith = (options: { readonly timeout: Duration.Input }) =>
    Layer.effect(MailSearch, make(options));
  static readonly layer = MailSearch.layerWith({ timeout: SEARCH_TIMEOUT });
}
