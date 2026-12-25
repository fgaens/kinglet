import {
  MailError,
  normalizeSender,
  ruleCovers,
  type Account,
  type AccountId,
  type IsoDateTime,
  type MailboxId,
  type MessageDetail,
  type MessageId,
} from "@kinglet/contracts";
import {
  Context,
  Effect,
  FiberMap,
  Layer,
  Option,
  Queue,
  RcMap,
  Schedule,
  Stream,
  type Duration,
  type Redacted,
} from "effect";
import { OAuthTokens } from "../oauth/OAuthTokens.ts";
import { SecretStore } from "../secrets/SecretStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { MailArrivals } from "./MailArrivals.ts";
import { MailEvents } from "./MailEvents.ts";
import {
  MailProviderError,
  type AccountCredentials,
  type ConnectTarget,
  type MailConnection,
  type MailProviderAdapter,
} from "./MailProvider.ts";
import { MailProviders } from "./MailProviders.ts";
import { MailStore, type ArrivalRecord, type ListScope, type StoredMailbox } from "./MailStore.ts";
import { parseMessage } from "./parseMessage.ts";

export const INITIAL_WINDOW = 500;
export const OLDER_PAGE = 100;
export const LOAD_BATCH = 500;
export const BODY_PREFETCH = 50;
export const BODY_BATCH_COUNT = 10;
export const BODY_BATCH_BYTES = 20 * 1024 * 1024;
export const POLL_INTERVAL = "5 minutes";
export const WATCH_DEBOUNCE: Duration.Input = "1 second";

export class WatchDebounce extends Context.Reference<Duration.Input>("kinglet/mail/WatchDebounce", {
  defaultValue: () => WATCH_DEBOUNCE,
}) {}

export const toMailError = (error: MailProviderError) =>
  new MailError({ reason: error.reason, message: error.message });

const now = () => new Date().toISOString() as IsoDateTime;

interface BodyRequest {
  readonly id: MessageId;
  readonly uid: number;
  readonly size?: number;
}

export const bodyBatches = (
  messages: ReadonlyArray<BodyRequest>,
): ReadonlyArray<ReadonlyArray<BodyRequest>> => {
  const batches: Array<Array<BodyRequest>> = [];
  let current: Array<BodyRequest> = [];
  let bytes = 0;
  for (const message of messages) {
    const size = message.size ?? 0;
    if (
      current.length > 0 &&
      (current.length >= BODY_BATCH_COUNT || bytes + size > BODY_BATCH_BYTES)
    ) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(message);
    bytes += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
};

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const events = yield* MailEvents;
  const secrets = yield* SecretStore;
  const providers = yield* MailProviders;
  const tokens = yield* OAuthTokens;
  const arrivals = yield* MailArrivals;
  const settings = yield* ServerSettingsStore;
  const watchDebounce = yield* WatchDebounce;
  const workers = yield* FiberMap.make<AccountId>();
  const triggers = new Map<AccountId, Queue.Queue<void>>();
  const synced = new Set<MailboxId>();

  const credentialsFor = Effect.fn("MailSync.credentialsFor")(function* (
    account: Account,
    rejected: Redacted.Redacted<string> | undefined,
  ) {
    if (account.auth._tag === "oauth") {
      const accessToken = yield* tokens.accessToken(
        { id: account.id, email: account.email, provider: account.auth.provider },
        rejected === undefined ? {} : { rejected },
      );
      const credentials: AccountCredentials = { _tag: "oauth", accessToken };
      return credentials;
    }
    const password = yield* secrets.get(account.id);
    if (Option.isNone(password)) {
      return yield* new MailProviderError({
        reason: "auth",
        message: "The account password is missing",
      });
    }
    const credentials: AccountCredentials = { _tag: "password", password: password.value };
    return credentials;
  });

  const loadTarget = Effect.fn("MailSync.loadTarget")(function* (
    accountId: AccountId,
    rejected?: Redacted.Redacted<string>,
  ) {
    const account = yield* store.getAccount(accountId);
    if (Option.isNone(account)) {
      return yield* new MailProviderError({ reason: "notFound", message: "Account not found" });
    }
    const target: ConnectTarget = {
      config: account.value.config,
      credentials: yield* credentialsFor(account.value, rejected),
    };
    return { account: account.value, target, adapter: providers.forKind(account.value.provider) };
  });

  const rejectedToken = (target: ConnectTarget, error: MailProviderError) =>
    error.reason === "auth" && error.signInRequired !== true && target.credentials._tag === "oauth"
      ? Option.some(target.credentials.accessToken)
      : Option.none();

  const withTarget = <A, R>(
    accountId: AccountId,
    use: (loaded: {
      readonly target: ConnectTarget;
      readonly adapter: MailProviderAdapter;
    }) => Effect.Effect<A, MailProviderError, R>,
  ) =>
    loadTarget(accountId).pipe(
      Effect.flatMap((loaded) =>
        use(loaded).pipe(
          Effect.catch((error) =>
            Option.match(rejectedToken(loaded.target, error), {
              onNone: () => Effect.fail(error),
              onSome: (rejected) => loadTarget(accountId, rejected).pipe(Effect.flatMap(use)),
            }),
          ),
        ),
      ),
    );

  const connections = yield* RcMap.make({
    lookup: (accountId: AccountId) =>
      withTarget(accountId, ({ adapter, target }) => adapter.connect(target)),
    idleTimeToLive: "10 minutes",
  });

  const withConnection = <A>(
    accountId: AccountId,
    use: (connection: MailConnection) => Effect.Effect<A, MailProviderError>,
  ) =>
    Effect.scoped(RcMap.get(connections, accountId).pipe(Effect.flatMap(use))).pipe(
      Effect.tapError((error) => {
        if (error.folderChanged === true) {
          return Effect.sync(() => {
            const queue = triggers.get(accountId);
            if (queue !== undefined) Queue.offerUnsafe(queue, undefined);
          });
        }
        return error.reason === "unreachable" || error.reason === "protocol"
          ? RcMap.invalidate(connections, accountId)
          : Effect.void;
      }),
    );

  const arrivalFor = (mailbox: StoredMailbox, uidValidity: string) =>
    Effect.gen(function* () {
      if (
        mailbox.role !== "inbox" ||
        mailbox.uidValidity === null ||
        mailbox.uidValidity !== uidValidity ||
        mailbox.uidNext === null
      )
        return undefined;
      const current = yield* settings.get;
      const { autoTriage, rules } = current.assistant;
      const waits =
        autoTriage &&
        (current.notifications.newMail === "smart" ||
          rules.some((rule) => rule.onNewMail && ruleCovers(rule, mailbox.accountId)));
      const record: ArrivalRecord = {
        uidValidity,
        uidNext: mailbox.uidNext,
        waits,
        deadlineMillis: arrivals.deadlineMillis,
        catchUp: !synced.has(mailbox.id),
      };
      return record;
    });

  const syncMailbox = Effect.fn("MailSync.syncMailbox")(function* (
    connection: MailConnection,
    mailbox: StoredMailbox,
  ) {
    const state = yield* connection.folderState(mailbox.path);
    if (mailbox.uidValidity !== null && mailbox.uidValidity !== state.uidValidity) {
      yield* store.clearMessages(mailbox.id);
      yield* arrivals.publish(yield* arrivals.reset(mailbox.id));
    }
    const arrival = yield* arrivalFor(mailbox, state.uidValidity);
    const bounds = yield* store.uidBounds(mailbox.id);
    let changed = 0;
    if (
      bounds.max === null ||
      (mailbox.uidValidity !== null && mailbox.uidValidity !== state.uidValidity)
    ) {
      const headers = yield* connection.fetchNewest(mailbox.path, INITIAL_WINDOW);
      yield* store.upsertHeaders(mailbox.accountId, mailbox.id, headers, arrival);
      changed += headers.length;
    } else {
      const fresh = yield* connection.fetchUidRange(mailbox.path, bounds.max + 1);
      yield* store.upsertHeaders(mailbox.accountId, mailbox.id, fresh, arrival);
      changed += fresh.length;
      const minUid = bounds.min ?? 1;
      const flags = yield* connection.fetchFlags(mailbox.path, minUid);
      changed += yield* store.reconcileFlags(mailbox.id, minUid, flags);
    }
    yield* store.updateMailboxState(mailbox.id, {
      uidValidity: state.uidValidity,
      uidNext: state.uidNext,
      total: state.exists,
      unread: state.unseen,
    });
    synced.add(mailbox.id);
    return {
      changed: changed > 0,
      countsChanged: mailbox.total !== state.exists || mailbox.unread !== state.unseen,
    };
  });

  const fetchBodies = Effect.fn("MailSync.fetchBodies")(function* (
    connection: MailConnection,
    mailbox: StoredMailbox,
    messages: ReadonlyArray<BodyRequest>,
    options: { readonly uidValidity?: string | null; readonly skipUnreadable?: boolean } = {},
  ) {
    let saved = 0;
    for (const batch of bodyBatches(messages)) {
      const sources = yield* connection.fetchSource(
        mailbox.path,
        batch.map((message) => message.uid),
        options.uidValidity,
      );
      for (const message of batch) {
        const source = sources.get(message.uid);
        if (source === undefined) continue;
        const parsed = yield* Effect.tryPromise({
          try: () => parseMessage(source),
          catch: (cause) =>
            new MailProviderError({ reason: "notFound", message: "Could not read message", cause }),
        }).pipe(
          Effect.catchDefect((cause) =>
            Effect.fail(
              new MailProviderError({
                reason: "notFound",
                message: "Could not read message",
                cause,
              }),
            ),
          ),
          Effect.map(Option.some),
          Effect.catch((error) =>
            options.skipUnreadable === true
              ? Effect.logWarning(`Skipped unreadable message ${message.id}`, error.cause).pipe(
                  Effect.as(Option.none()),
                )
              : Effect.fail(error),
          ),
        );
        if (Option.isNone(parsed)) continue;
        yield* store.saveBody(message.id, parsed.value.body, parsed.value.snippet);
        saved++;
      }
    }
    return saved;
  });

  const syncPass = Effect.fn("MailSync.syncPass")(function* (accountId: AccountId) {
    yield* store.setSyncStatus(accountId, { _tag: "syncing" });
    yield* events.publish({ _tag: "AccountsChanged" });
    yield* withConnection(accountId, (connection) =>
      Effect.gen(function* () {
        const folders = yield* connection.listFolders;
        const mailboxes = yield* store.replaceFolders(accountId, folders);
        yield* events.publish({ _tag: "MailboxesChanged", accountId });
        const changedIds: Array<MailboxId> = [];
        for (const mailbox of mailboxes.filter((entry) => entry.synced)) {
          const result = yield* syncMailbox(connection, mailbox).pipe(
            Effect.catchIf(
              (error) => error.reason === "protocol" && mailbox.role !== "inbox",
              (error) =>
                Effect.logWarning(`Could not sync folder ${mailbox.path}`, error.message).pipe(
                  Effect.as({ changed: false, countsChanged: false }),
                ),
            ),
          );
          if (result.changed) changedIds.push(mailbox.id);
          if (result.countsChanged) yield* events.publish({ _tag: "MailboxesChanged", accountId });
        }
        if (changedIds.length > 0)
          yield* events.publish({ _tag: "MessagesChanged", accountId, mailboxIds: changedIds });
        const inbox = mailboxes.find((mailbox) => mailbox.role === "inbox");
        if (inbox !== undefined) {
          const missing = yield* store.messagesWithoutBody(inbox.id, BODY_PREFETCH);
          const saved = yield* fetchBodies(
            connection,
            inbox,
            missing.map((message) => ({
              id: message.summary.id,
              uid: message.uid,
              size: message.summary.size,
            })),
            { skipUnreadable: true },
          );
          if (saved > 0)
            yield* events.publish({ _tag: "MessagesChanged", accountId, mailboxIds: [inbox.id] });
        }
      }),
    );
    const at = now();
    yield* store.setSyncStatus(accountId, { _tag: "idle", lastSyncedAt: at });
    yield* store.recordPass(accountId, { _tag: "ok", at });
    yield* events.publish({ _tag: "AccountsChanged" });
  });

  const watchInbox = (accountId: AccountId, queue: Queue.Queue<void>) => {
    let rejected: Redacted.Redacted<string> | undefined;
    let passwordRefused = false;
    return Stream.unwrap(
      Effect.suspend(() => loadTarget(accountId, rejected)).pipe(
        Effect.map(({ adapter, target }) =>
          adapter.watchInbox(target).pipe(
            Stream.tapError((error) =>
              Effect.sync(() => {
                rejected = Option.getOrUndefined(rejectedToken(target, error));
                passwordRefused = error.reason === "auth" && target.credentials._tag === "password";
              }),
            ),
          ),
        ),
      ),
    ).pipe(
      Stream.debounce(watchDebounce),
      Stream.runForEach(() => Queue.offer(queue, undefined)),
      Effect.retry({
        schedule: Schedule.spaced("30 seconds"),
        while: (error) =>
          error.signInRequired !== true && error.reason !== "notFound" && !passwordRefused,
      }),
      Effect.ignore,
    );
  };

  const worker = (accountId: AccountId, queue: Queue.Queue<void>) =>
    Effect.gen(function* () {
      let watcher = yield* Effect.forkScoped(watchInbox(accountId, queue));
      let failures = 0;
      while (true) {
        const result = yield* syncPass(accountId).pipe(
          Effect.catchDefect((defect) =>
            Effect.logError("Sync pass crashed", defect).pipe(
              Effect.andThen(
                Effect.fail(
                  new MailProviderError({
                    reason: "protocol",
                    message: "Sync failed unexpectedly",
                  }),
                ),
              ),
            ),
          ),
          Effect.result,
        );
        let wait = Effect.sleep(POLL_INTERVAL);
        if (result._tag === "Failure") {
          failures++;
          const signInRequired = result.failure.signInRequired === true;
          const at = now();
          yield* store.setSyncStatus(accountId, {
            _tag: "error",
            message: result.failure.message,
            at,
            ...(signInRequired ? { signInRequired } : {}),
          });
          yield* store.recordPass(accountId, {
            _tag: "error",
            message: result.failure.message,
            at,
            reason: signInRequired
              ? "signInRequired"
              : result.failure.reason === "notFound"
                ? "notFound"
                : "failed",
          });
          yield* events.publish({ _tag: "AccountsChanged" });
          if (result.failure.reason === "notFound") return;
          if (signInRequired) {
            triggers.delete(accountId);
            return;
          }
          wait = Effect.sleep(`${Math.min(300, 5 * 2 ** Math.min(failures, 6))} seconds`);
        } else {
          failures = 0;
          if (watcher.pollUnsafe() !== undefined) {
            watcher = yield* Effect.forkScoped(watchInbox(accountId, queue));
          }
        }
        yield* Effect.raceFirst(wait, Queue.take(queue));
      }
    }).pipe(Effect.scoped);

  const start = Effect.fn("MailSync.start")(function* (accountId: AccountId) {
    let queue = triggers.get(accountId);
    if (queue === undefined) {
      queue = yield* Queue.sliding<void>(1);
      triggers.set(accountId, queue);
    }
    yield* FiberMap.run(workers, accountId, { onlyIfMissing: true })(worker(accountId, queue));
  });

  const stop = Effect.fn("MailSync.stop")(function* (accountId: AccountId) {
    yield* FiberMap.remove(workers, accountId);
    triggers.delete(accountId);
    yield* RcMap.invalidate(connections, accountId);
  });

  const trigger = Effect.fn("MailSync.trigger")(function* (accountId: AccountId) {
    const queue = triggers.get(accountId);
    if (queue === undefined) return yield* start(accountId);
    yield* Queue.offer(queue, undefined);
  });

  const requireMailbox = (mailboxId: MailboxId) =>
    store.getMailbox(mailboxId).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(new MailError({ reason: "notFound", message: "Folder not found" })),
          onSome: Effect.succeed,
        }),
      ),
    );

  const openMailbox = Effect.fn("MailSync.openMailbox")(function* (mailboxId: MailboxId) {
    const mailbox = yield* requireMailbox(mailboxId);
    if (!mailbox.synced) {
      yield* store.markSynced(mailbox.id);
      yield* trigger(mailbox.accountId);
    }
  });

  const syncNow = (mailbox: StoredMailbox) =>
    Effect.gen(function* () {
      if (!mailbox.synced) yield* store.markSynced(mailbox.id);
      const result = yield* withConnection(mailbox.accountId, (connection) =>
        Effect.gen(function* () {
          const synced = yield* syncMailbox(connection, mailbox);
          const missing = yield* store.messagesWithoutBody(mailbox.id, BODY_PREFETCH);
          const saved = yield* fetchBodies(
            connection,
            mailbox,
            missing.map((message) => ({
              id: message.summary.id,
              uid: message.uid,
              size: message.summary.size,
            })),
            { skipUnreadable: true },
          );
          return { ...synced, changed: synced.changed || saved > 0 };
        }),
      ).pipe(Effect.mapError(toMailError));
      if (result.changed) {
        yield* events.publish({
          _tag: "MessagesChanged",
          accountId: mailbox.accountId,
          mailboxIds: [mailbox.id],
        });
      }
      if (result.countsChanged) {
        yield* events.publish({ _tag: "MailboxesChanged", accountId: mailbox.accountId });
      }
    });

  const syncFolder = Effect.fn("MailSync.syncFolder")(function* (mailboxId: MailboxId) {
    const mailbox = yield* requireMailbox(mailboxId);
    if (mailbox.synced && mailbox.uidValidity !== null) return;
    yield* syncNow(mailbox);
  });

  const loadOlderIn = (mailbox: StoredMailbox) =>
    Effect.gen(function* () {
      const bounds = yield* store.uidBounds(mailbox.id);
      if (bounds.min === null) return 0;
      const headers = yield* withConnection(mailbox.accountId, (connection) =>
        connection.fetchOlder(mailbox.path, bounds.min ?? 1, OLDER_PAGE, mailbox.uidValidity),
      ).pipe(Effect.mapError(toMailError));
      yield* store.upsertHeaders(mailbox.accountId, mailbox.id, headers);
      if (headers.length > 0) {
        yield* events.publish({
          _tag: "MessagesChanged",
          accountId: mailbox.accountId,
          mailboxIds: [mailbox.id],
        });
      }
      return headers.length;
    });

  const loadBackTo = Effect.fn("MailSync.loadBackTo")(function* (
    mailboxId: MailboxId,
    since: IsoDateTime,
  ) {
    yield* syncNow(yield* requireMailbox(mailboxId));
    const mailbox = yield* requireMailbox(mailboxId);
    const loadedFrom = (yield* store.uidBounds(mailboxId)).min;
    if (loadedFrom === null) return;
    const dated = yield* withConnection(mailbox.accountId, (connection) =>
      connection.searchSince(mailbox.path, new Date(since), mailbox.uidValidity),
    ).pipe(Effect.mapError(toMailError));
    const missing = dated.filter((uid) => uid < loadedFrom).toSorted((a, b) => b - a);
    for (let index = 0; index < missing.length; index += LOAD_BATCH) {
      const batch = missing.slice(index, index + LOAD_BATCH);
      const headers = yield* withConnection(mailbox.accountId, (connection) =>
        connection.fetchHeaders(mailbox.path, batch, mailbox.uidValidity),
      ).pipe(Effect.mapError(toMailError));
      yield* store.upsertHeaders(mailbox.accountId, mailbox.id, headers);
      if (headers.length > 0) {
        yield* events.publish({
          _tag: "MessagesChanged",
          accountId: mailbox.accountId,
          mailboxIds: [mailbox.id],
        });
      }
    }
  });

  const loadOlder = Effect.fn("MailSync.loadOlder")(function* (scope: ListScope) {
    if (scope._tag === "snoozed" || scope._tag === "replyLater") return;
    if (scope._tag === "mailbox") {
      yield* loadOlderIn(yield* requireMailbox(scope.mailboxId));
      return;
    }
    const inboxes = (yield* store.listMailboxes()).filter((mailbox) => mailbox.role === "inbox");
    yield* Effect.forEach(inboxes, loadOlderIn, { concurrency: 4, discard: true });
  });

  const getDetail = Effect.fn("MailSync.getDetail")(function* (
    messageId: MessageId,
    options: { readonly markSeen?: boolean } = {},
  ) {
    const found = yield* store.getMessage(messageId);
    if (Option.isNone(found))
      return yield* new MailError({ reason: "notFound", message: "Message not found" });
    const message = found.value;
    const mailbox = yield* requireMailbox(message.summary.mailboxId);
    let body = yield* store.getBody(messageId);
    if (Option.isNone(body)) {
      yield* withConnection(mailbox.accountId, (connection) =>
        fetchBodies(connection, mailbox, [{ id: messageId, uid: message.uid }], {
          uidValidity: mailbox.uidValidity,
        }),
      ).pipe(Effect.mapError(toMailError));
      body = yield* store.getBody(messageId);
    }
    if (Option.isNone(body))
      return yield* new MailError({ reason: "notFound", message: "Message body is gone" });
    if (!message.summary.flags.seen && options.markSeen !== false) {
      yield* withConnection(mailbox.accountId, (connection) =>
        connection.setFlags(mailbox.path, [message.uid], { add: ["seen"] }, mailbox.uidValidity),
      ).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            yield* store.setLocalFlags(messageId, { seen: true });
            yield* store.adjustCounts(mailbox.id, { total: 0, unread: -1 });
            yield* events.publish({
              _tag: "MessagesChanged",
              accountId: mailbox.accountId,
              mailboxIds: [mailbox.id],
            });
            yield* events.publish({ _tag: "MailboxesChanged", accountId: mailbox.accountId });
          }),
        ),
        Effect.catch((error) => Effect.logWarning("Could not mark message as read", error.message)),
      );
    }
    const refreshed = Option.getOrElse(yield* store.getMessage(messageId), () => message);
    const requestedAt =
      body.value.unsubscribe === null
        ? null
        : yield* store.unsubscribeRequestedAt(
            normalizeSender(refreshed.summary.from[0]?.address ?? ""),
          );
    const detail: MessageDetail = store.toDetail(refreshed, body.value, requestedAt);
    return detail;
  });

  const accounts = yield* store.listAccounts;
  yield* Effect.forEach(accounts, (account) => start(account.id), { discard: true });

  return {
    start,
    stop,
    trigger,
    openMailbox,
    syncFolder,
    loadBackTo,
    loadOlder,
    getDetail,
    withConnection,
    withTarget,
  };
});

export class MailSync extends Context.Service<MailSync, Effect.Success<typeof make>>()(
  "kinglet/mail/MailSync",
) {
  static readonly layer = Layer.effect(MailSync, make);
}
