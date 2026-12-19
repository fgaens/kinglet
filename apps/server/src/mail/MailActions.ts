import {
  MailError,
  type AccountId,
  type FlagUpdate,
  type MailboxId,
  type MessageFlags,
  type MessageId,
  type MoveTarget,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";
import { MailEvents } from "./MailEvents.ts";
import { MailStore, type StoredMailbox, type StoredMessage } from "./MailStore.ts";
import { MailSync, toMailError } from "./MailSync.ts";

interface Group {
  readonly mailbox: StoredMailbox;
  readonly messages: ReadonlyArray<StoredMessage>;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* MailStore;
  const sync = yield* MailSync;
  const events = yield* MailEvents;

  const resolve = Effect.fn("MailActions.resolve")(function* (ids: ReadonlyArray<MessageId>) {
    const messages = yield* store.getMessages(ids);
    if (messages.length === 0) {
      return yield* new MailError({ reason: "notFound", message: "Message not found" });
    }
    const byMailbox = new Map<MailboxId, Array<StoredMessage>>();
    for (const message of messages) {
      const list = byMailbox.get(message.summary.mailboxId) ?? [];
      list.push(message);
      byMailbox.set(message.summary.mailboxId, list);
    }
    const groups: Array<Group> = [];
    for (const [mailboxId, list] of byMailbox) {
      const mailbox = yield* store.getMailbox(mailboxId);
      if (Option.isSome(mailbox)) groups.push({ mailbox: mailbox.value, messages: list });
    }
    return groups;
  });

  const notify = (accountId: AccountId, mailboxIds: ReadonlyArray<MailboxId>) =>
    Effect.gen(function* () {
      yield* events.publish({ _tag: "MessagesChanged", accountId, mailboxIds: [...mailboxIds] });
      yield* events.publish({ _tag: "MailboxesChanged", accountId });
    });

  const uidsOf = (group: Group) => group.messages.map((message) => message.uid);

  const setFlags = Effect.fn("MailActions.setFlags")(function* (
    ids: ReadonlyArray<MessageId>,
    update: FlagUpdate,
  ) {
    const add: Array<keyof MessageFlags> = [];
    const remove: Array<keyof MessageFlags> = [];
    for (const flag of ["seen", "flagged"] as const) {
      const value = update[flag];
      if (value === true) add.push(flag);
      if (value === false) remove.push(flag);
    }
    if (add.length === 0 && remove.length === 0) return;
    for (const group of yield* resolve(ids)) {
      const { mailbox } = group;
      yield* sync
        .withConnection(mailbox.accountId, (connection) =>
          connection.setFlags(mailbox.path, uidsOf(group), { add, remove }, mailbox.uidValidity),
        )
        .pipe(Effect.mapError(toMailError));
      let unreadDelta = 0;
      for (const message of group.messages) {
        if (update.seen !== undefined && update.seen === !message.summary.flags.seen) {
          unreadDelta += update.seen ? -1 : 1;
        }
        yield* store.setLocalFlags(message.summary.id, update);
      }
      if (unreadDelta !== 0)
        yield* store.adjustCounts(mailbox.id, { total: 0, unread: unreadDelta });
      yield* notify(mailbox.accountId, [mailbox.id]);
    }
  });

  const destinationFor = (source: StoredMailbox, target: MoveTarget) =>
    Effect.gen(function* () {
      if (target._tag === "role") {
        const found = yield* store.findMailboxByRole(source.accountId, target.role);
        if (Option.isNone(found)) {
          return yield* new MailError({
            reason: "notFound",
            message: `This account has no ${target.role} folder`,
          });
        }
        return found.value;
      }
      const found = yield* store.getMailbox(target.mailboxId);
      if (Option.isNone(found) || found.value.accountId !== source.accountId) {
        return yield* new MailError({
          reason: "notFound",
          message: "Messages can only be moved to a folder of the same account",
        });
      }
      return found.value;
    });

  const removeLocally = (group: Group, destination: StoredMailbox | null) =>
    Effect.gen(function* () {
      const unread = group.messages.filter((message) => !message.summary.flags.seen).length;
      const count = group.messages.length;
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* store.deleteMessages(group.messages.map((message) => message.summary.id));
            yield* store.adjustCounts(group.mailbox.id, { total: -count, unread: -unread });
            if (destination !== null) {
              yield* store.adjustCounts(destination.id, { total: count, unread });
            }
          }),
        )
        .pipe(Effect.orDie);
      yield* notify(
        group.mailbox.accountId,
        destination === null ? [group.mailbox.id] : [group.mailbox.id, destination.id],
      );
      yield* sync.trigger(group.mailbox.accountId);
    });

  const moveGroup = (group: Group, destination: StoredMailbox) =>
    Effect.gen(function* () {
      if (destination.id === group.mailbox.id) return;
      yield* sync
        .withConnection(group.mailbox.accountId, (connection) =>
          connection.move(
            group.mailbox.path,
            uidsOf(group),
            destination.path,
            group.mailbox.uidValidity,
          ),
        )
        .pipe(Effect.mapError(toMailError));
      yield* removeLocally(group, destination);
    });

  const move = Effect.fn("MailActions.move")(function* (
    ids: ReadonlyArray<MessageId>,
    target: MoveTarget,
  ) {
    const groups = yield* resolve(ids);
    const planned: Array<readonly [Group, StoredMailbox]> = [];
    for (const group of groups) planned.push([group, yield* destinationFor(group.mailbox, target)]);
    for (const [group, destination] of planned) yield* moveGroup(group, destination);
  });

  const remove = Effect.fn("MailActions.delete")(function* (ids: ReadonlyArray<MessageId>) {
    for (const group of yield* resolve(ids)) {
      if (group.mailbox.role === "trash") {
        yield* sync
          .withConnection(group.mailbox.accountId, (connection) =>
            connection.expunge(group.mailbox.path, uidsOf(group), group.mailbox.uidValidity),
          )
          .pipe(Effect.mapError(toMailError));
        yield* removeLocally(group, null);
      } else {
        yield* moveGroup(
          group,
          yield* destinationFor(group.mailbox, { _tag: "role", role: "trash" }),
        );
      }
    }
  });

  return { setFlags, move, delete: remove };
});

export class MailActions extends Context.Service<MailActions, Effect.Success<typeof make>>()(
  "kinglet/mail/MailActions",
) {
  static readonly layer = Layer.effect(MailActions, make);
}
