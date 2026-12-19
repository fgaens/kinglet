import {
  SCREENED_OUT_FOLDER,
  ScreenerError,
  normalizeSender,
  type AccountId,
  type IsoDateTime,
  type MailboxId,
  type MessageId,
  type ScreeningDecision,
  type SenderDestination,
  type ServerSettings,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Semaphore, Stream } from "effect";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { MailActions } from "./MailActions.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailStore } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";
import {
  SenderStore,
  type AutoDecision,
  type MessageRef,
  type UndecidedMessage,
} from "./SenderStore.ts";

const now = () => new Date().toISOString() as IsoDateTime;

export const decideAutomatically = (
  messages: ReadonlyArray<UndecidedMessage>,
  own: ReadonlySet<string>,
  contacted: ReadonlySet<string>,
): ReadonlyArray<AutoDecision> => {
  const decisions = new Map<
    string,
    AutoDecision & { readonly current: UndecidedMessage["current"] }
  >();
  for (const message of messages) {
    const base = { address: message.sender, name: message.name, current: message.current };
    const decision: AutoDecision & { readonly current: UndecidedMessage["current"] } = own.has(
      message.sender,
    )
      ? { ...base, decision: "pending", source: "screened" }
      : message.belowMark && message.current === null
        ? { ...base, decision: "allowed", source: "grandfathered" }
        : contacted.has(message.sender)
          ? { ...base, decision: "allowed", source: "contacted" }
          : message.isReply
            ? { ...base, decision: "allowed", source: "reply" }
            : { ...base, decision: "pending", source: "screened" };
    const previous = decisions.get(message.sender);
    if (
      previous === undefined ||
      (previous.decision === "pending" && decision.decision === "allowed")
    )
      decisions.set(message.sender, decision);
  }
  return [...decisions.values()]
    .filter((entry) => entry.current === null || entry.decision !== "pending")
    .map(({ current: _current, ...entry }) => entry);
};

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const senders = yield* SenderStore;
  const actions = yield* MailActions;
  const sync = yield* MailSync;
  const events = yield* MailEvents;
  const settings = yield* ServerSettingsStore;
  const lock = Semaphore.makeUnsafe(1);

  const refresh = Effect.gen(function* () {
    const inboxes = (yield* store.listMailboxes()).filter((mailbox) => mailbox.role === "inbox");
    const byAccount = new Map<AccountId, Array<MailboxId>>();
    for (const inbox of inboxes) {
      byAccount.set(inbox.accountId, [...(byAccount.get(inbox.accountId) ?? []), inbox.id]);
    }
    yield* events.publish({ _tag: "ScreenerChanged" });
    for (const [accountId, mailboxIds] of byAccount) {
      yield* events.publish({ _tag: "MessagesChanged", accountId, mailboxIds });
      yield* events.publish({ _tag: "MailboxesChanged", accountId });
    }
  });

  const screenedOutFolder = (accountId: AccountId) =>
    Effect.gen(function* () {
      const find = store
        .listMailboxes(accountId)
        .pipe(
          Effect.map((mailboxes) =>
            Option.fromNullishOr(mailboxes.find((mailbox) => mailbox.path === SCREENED_OUT_FOLDER)),
          ),
        );
      let folder = yield* find;
      if (Option.isNone(folder)) {
        yield* sync.withConnection(accountId, (connection) =>
          Effect.gen(function* () {
            yield* connection.createFolder(SCREENED_OUT_FOLDER);
            yield* store.replaceFolders(accountId, yield* connection.listFolders);
          }),
        );
        yield* events.publish({ _tag: "MailboxesChanged", accountId });
        folder = yield* find;
      }
      if (Option.isNone(folder)) {
        return yield* Effect.fail(
          new ScreenerError({ reason: "mail", message: `Could not create ${SCREENED_OUT_FOLDER}` }),
        );
      }
      if (!folder.value.synced) yield* store.markSynced(folder.value.id);
      return folder.value.id;
    });

  const byAccount = (refs: ReadonlyArray<MessageRef>) => {
    const groups = new Map<AccountId, Array<MessageId>>();
    for (const ref of refs)
      groups.set(ref.accountId, [...(groups.get(ref.accountId) ?? []), ref.id]);
    return groups;
  };

  const moveDenied = Effect.gen(function* () {
    const refs = yield* senders.deniedInboxMessages;
    for (const [accountId, ids] of byAccount(refs)) {
      const folder = yield* screenedOutFolder(accountId);
      yield* actions.move(ids, { _tag: "mailbox", mailboxId: folder });
    }
    return refs;
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "ScreenerError"
        ? error
        : new ScreenerError({
            reason: "mail",
            message: `Could not move mail to ${SCREENED_OUT_FOLDER}: ${error.message}`,
          }),
    ),
  );

  const moveBack = (addresses: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const refs = yield* senders.screenedOutMessagesOf(addresses);
      for (const ids of byAccount(refs).values()) {
        yield* actions.move(ids, { _tag: "role", role: "inbox" });
      }
    }).pipe(
      Effect.mapError(
        (error) =>
          new ScreenerError({
            reason: "mail",
            message: `Could not move mail back to the inbox: ${error.message}`,
          }),
      ),
    );

  const syncSentFolders = Effect.gen(function* () {
    for (const account of yield* store.listAccounts) {
      const sent = yield* store.findMailboxByRole(account.id, "sent");
      if (Option.isSome(sent) && !sent.value.synced) {
        yield* store.markSynced(sent.value.id);
        yield* sync.trigger(account.id);
      }
    }
  });

  const pass = (current: ServerSettings) =>
    Effect.gen(function* () {
      if (!current.screener.enabled) return;
      yield* syncSentFolders;
      yield* senders.markNewInboxes;
      const undecided = yield* senders.undecidedInboxMessages;
      const own = yield* senders.ownAddresses;
      const contacted = yield* senders.contacted([
        ...new Set(undecided.map((message) => message.sender)),
      ]);
      const decisions = decideAutomatically(undecided, own, contacted);
      if (decisions.length > 0) yield* senders.autoDecide(decisions, now());
      const moved = current.screener.moveScreenedOut
        ? (yield* moveDenied.pipe(
            Effect.catch((error) =>
              Effect.logWarning(error.message).pipe(Effect.as([] as ReadonlyArray<MessageRef>)),
            ),
          )).length
        : 0;
      if (decisions.length > 0 || moved > 0) yield* refresh;
    });

  const screen = lock
    .withPermits(1)(Effect.flatMap(settings.get, pass))
    .pipe(
      Effect.catchDefect((defect) => Effect.logError("Screening failed", defect)),
      Effect.withSpan("MailScreener.screen"),
    );

  const enable = Effect.gen(function* () {
    yield* senders.clearMarks;
    yield* senders.grandfather(now());
    yield* syncSentFolders;
  });

  const onSettingsChange = (previous: ServerSettings, next: ServerSettings) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const wasOn = previous.screener.enabled;
          const isOn = next.screener.enabled;
          if (!wasOn && isOn) yield* enable;
          if (
            wasOn !== isOn ||
            (isOn && !previous.screener.moveScreenedOut && next.screener.moveScreenedOut)
          ) {
            yield* pass(next);
            yield* refresh;
          }
        }),
      )
      .pipe(
        Effect.catchDefect((defect) =>
          Effect.logError("Applying Screener settings failed", defect),
        ),
      );

  const changes = yield* settings.subscribe;
  let previous = yield* settings.get;
  yield* changes.pipe(
    Stream.runForEach((next) =>
      Effect.suspend(() => {
        const before = previous;
        previous = next;
        return onSettingsChange(before, next);
      }),
    ),
    Effect.forkScoped,
  );

  yield* events.stream.pipe(
    Stream.filter((event) => event._tag === "MessagesChanged"),
    Stream.runForEach(() => screen),
    Effect.forkScoped,
  );

  const requireEnabled = Effect.gen(function* () {
    const current = yield* settings.get;
    if (!current.screener.enabled) {
      return yield* new ScreenerError({ reason: "disabled", message: "The Screener is off" });
    }
    return current;
  });

  const decide = Effect.fn("MailScreener.decide")(function* (
    addresses: ReadonlyArray<string>,
    decision: ScreeningDecision,
    destination?: SenderDestination,
  ) {
    const current = yield* requireEnabled;
    const normalized = [
      ...new Set(addresses.map(normalizeSender).filter((address) => address !== "")),
    ];
    if (normalized.length === 0) {
      return yield* new ScreenerError({
        reason: "invalidAddress",
        message: "Give at least one sender address",
      });
    }
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        yield* senders.userDecide(normalized, decision, now());
        if (decision === "allowed" && destination !== undefined) {
          yield* senders.setDestination(normalized, destination, now());
          yield* events.publish({ _tag: "SendersChanged" });
        }
        const moving =
          decision === "allowed"
            ? moveBack(normalized).pipe(Effect.as([] as ReadonlyArray<MessageRef>))
            : current.screener.moveScreenedOut
              ? moveDenied
              : Effect.succeed([] as ReadonlyArray<MessageRef>);
        return yield* moving.pipe(Effect.ensuring(refresh));
      }),
    );
  });

  const hiddenAmong = (ids: ReadonlyArray<MessageId>) =>
    Effect.gen(function* () {
      const current = yield* settings.get;
      if (!current.screener.enabled) return new Set<MessageId>();
      return yield* senders.hiddenAmong(ids);
    });

  const deniedAmong = (ids: ReadonlyArray<MessageId>) =>
    Effect.gen(function* () {
      const current = yield* settings.get;
      if (!current.screener.enabled) return new Set<MessageId>();
      return yield* senders.deniedAmong(ids);
    });

  const hiddenUnreadByInbox = Effect.gen(function* () {
    const current = yield* settings.get;
    return yield* senders.hiddenUnreadByInbox(current.screener.enabled);
  });

  const listSenders = (decision: "pending" | "denied") =>
    Effect.gen(function* () {
      const current = yield* settings.get;
      if (!current.screener.enabled) return [];
      return yield* senders.listSenders(decision);
    });

  return {
    screen,
    decide,
    requireEnabled,
    hiddenAmong,
    deniedAmong,
    hiddenUnreadByInbox,
    listSenders,
    summary: senders.summary,
    isEnabled: Effect.map(settings.get, (current) => current.screener.enabled),
  };
});

export class MailScreener extends Context.Service<MailScreener, Effect.Success<typeof make>>()(
  "kinglet/mail/MailScreener",
) {
  static readonly layer = Layer.effect(MailScreener, make);
}
