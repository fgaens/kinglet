import {
  MailError,
  type AccountId,
  type IsoDateTime,
  type MailboxId,
  type MessageId,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Schedule } from "effect";
import { MailActions } from "./MailActions.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailStore, type StoredMessage } from "./MailStore.ts";

const now = () => new Date().toISOString() as IsoDateTime;

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const actions = yield* MailActions;
  const events = yield* MailEvents;

  const notify = (messages: ReadonlyArray<StoredMessage>) =>
    Effect.gen(function* () {
      const byAccount = new Map<AccountId, Set<MailboxId>>();
      for (const { summary } of messages) {
        const set = byAccount.get(summary.accountId) ?? new Set<MailboxId>();
        set.add(summary.mailboxId);
        byAccount.set(summary.accountId, set);
      }
      for (const [accountId, mailboxIds] of byAccount) {
        yield* events.publish({ _tag: "MessagesChanged", accountId, mailboxIds: [...mailboxIds] });
      }
    });

  const requireMessages = Effect.fn("MailSnooze.requireMessages")(function* (
    ids: ReadonlyArray<MessageId>,
  ) {
    const messages = yield* store.getMessages(ids);
    if (messages.length === 0) {
      return yield* new MailError({ reason: "notFound", message: "Message not found" });
    }
    return messages;
  });

  const snooze = Effect.fn("MailSnooze.snooze")(function* (
    ids: ReadonlyArray<MessageId>,
    until: IsoDateTime,
  ) {
    const wakeAt = new Date(until);
    if (Number.isNaN(wakeAt.getTime())) {
      return yield* new MailError({
        reason: "protocol",
        message: "Pick a valid time to snooze until",
      });
    }
    const messages = yield* requireMessages(ids);
    yield* store.snooze(
      messages.map((message) => message.summary.id),
      wakeAt.toISOString() as IsoDateTime,
      now(),
    );
    yield* notify(messages);
  });

  const unsnooze = Effect.fn("MailSnooze.unsnooze")(function* (ids: ReadonlyArray<MessageId>) {
    const messages = yield* requireMessages(ids);
    yield* store.unsnooze(messages.map((message) => message.summary.id));
    yield* notify(messages);
  });

  const releaseDue = Effect.gen(function* () {
    const ids = yield* store.takeDueSnoozes(now());
    if (ids.length === 0) return;
    const messages = yield* store.getMessages(ids);
    yield* actions
      .setFlags(ids, { seen: false })
      .pipe(
        Effect.catch((error) => Effect.logWarning("Could not mark woken messages unread", error)),
      );
    yield* notify(messages);
  }).pipe(Effect.withSpan("MailSnooze.releaseDue"));

  yield* releaseDue.pipe(
    Effect.catchDefect((defect) => Effect.logError("Snooze wake-up failed", defect)),
    Effect.repeat(Schedule.spaced("30 seconds")),
    Effect.forkScoped,
  );

  return { snooze, unsnooze, releaseDue, list: store.listSnoozes };
});

export class MailSnooze extends Context.Service<MailSnooze, Effect.Success<typeof make>>()(
  "kinglet/mail/MailSnooze",
) {
  static readonly layer = Layer.effect(MailSnooze, make);
}
