import {
  ReplyLaterError,
  type AccountId,
  type IsoDateTime,
  type MessageId,
  type MessageSummary,
  type ReplyLaterEntry,
  type ReplyLaterId,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Semaphore, Stream } from "effect";
import * as NodeCrypto from "node:crypto";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailStore } from "./MailStore.ts";
import { MailSync } from "./MailSync.ts";
import { ReplyLaterStore, conversationHeaders, type ReplyLaterRow } from "./ReplyLaterStore.ts";

const now = () => new Date().toISOString() as IsoDateTime;

export interface PreparedEntry {
  readonly accountId: AccountId;
  readonly headers: ReadonlyArray<string>;
  readonly subject: string;
  readonly fromName: string;
  readonly fromAddress: string;
}

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const entries = yield* ReplyLaterStore;
  const events = yield* MailEvents;
  const sync = yield* MailSync;
  const settings = yield* ServerSettingsStore;
  const checking = Semaphore.makeUnsafe(1);

  const changed = events.publish({ _tag: "ReplyLaterChanged" });

  const check = checking
    .withPermits(1)(
      Effect.gen(function* () {
        const extended = yield* entries.extendHeaders;
        const removed = yield* entries.removeRepliedInSent;
        if (extended > 0 || removed > 0) yield* changed;
      }),
    )
    .pipe(
      Effect.catchDefect((defect) => Effect.logError("Reply Later check failed", defect)),
      Effect.withSpan("ReplyLater.check"),
    );

  yield* events.stream.pipe(
    Stream.filter((event) => event._tag === "MessagesChanged"),
    Stream.runForEach(() => check),
    Effect.forkScoped,
  );

  const watchSent = (accountId: AccountId) =>
    Effect.gen(function* () {
      const sent = yield* store.findMailboxByRole(accountId, "sent");
      if (Option.isNone(sent) || sent.value.synced) return;
      yield* store.markSynced(sent.value.id);
      yield* sync.trigger(accountId);
    });

  const prepare = (messageId: MessageId) =>
    Effect.gen(function* () {
      const found = yield* store.getMessage(messageId);
      if (Option.isNone(found)) return Option.none<PreparedEntry>();
      const message = found.value;
      const body = yield* store.getBody(messageId);
      const headers = conversationHeaders(
        message,
        Option.match(body, { onNone: () => [], onSome: (value) => value.references }),
      );
      if (headers.length === 0) return Option.none<PreparedEntry>();
      const from = message.summary.from[0];
      return Option.some<PreparedEntry>({
        accountId: message.summary.accountId,
        headers,
        subject: message.summary.subject,
        fromName: from?.name ?? "",
        fromAddress: from?.address ?? "",
      });
    });

  const write = (entry: PreparedEntry, addedAt: IsoDateTime) =>
    Effect.gen(function* () {
      const existing = yield* entries.findEntry(entry.accountId, entry.headers);
      const id = Option.getOrElse(existing, () => NodeCrypto.randomUUID() as ReplyLaterId);
      if (Option.isNone(existing)) {
        yield* entries.insertEntry({
          id,
          accountId: entry.accountId,
          subject: entry.subject,
          fromName: entry.fromName,
          fromAddress: entry.fromAddress,
          addedAt,
        });
      }
      yield* entries.addHeaders(id, entry.headers);
      return [id, Option.isNone(existing)] as const;
    });

  const addOne = (messageId: MessageId, addedAt: IsoDateTime) =>
    Effect.gen(function* () {
      const prepared = yield* prepare(messageId);
      if (Option.isNone(prepared)) return Option.none<readonly [ReplyLaterId, boolean]>();
      const added = yield* write(prepared.value, addedAt);
      yield* watchSent(prepared.value.accountId);
      return Option.some(added);
    });

  const add = Effect.fn("ReplyLater.add")(function* (messageIds: ReadonlyArray<MessageId>) {
    const addedAt = now();
    const results = yield* Effect.forEach(messageIds, (messageId) => addOne(messageId, addedAt));
    const kept = results.flatMap((result) => (Option.isSome(result) ? [result.value] : []));
    if (kept.length === 0) {
      const known = yield* store.getMessages(messageIds);
      return yield* new ReplyLaterError(
        known.length === 0
          ? { reason: "notFound", message: "Message not found" }
          : {
              reason: "noMessageId",
              message: "This message has no Message-ID, so its conversation cannot be tracked",
            },
      );
    }
    yield* check;
    yield* changed;
    return {
      added: kept.filter(([, created]) => created).length,
      ids: [...new Set(kept.map(([id]) => id))],
    };
  });

  const remove = Effect.fn("ReplyLater.remove")(function* (ids: ReadonlyArray<ReplyLaterId>) {
    const removed = yield* entries.deleteEntries(ids);
    if (removed === 0) {
      return yield* new ReplyLaterError({
        reason: "notFound",
        message: "This conversation is not in Reply later",
      });
    }
    yield* changed;
  });

  const toEntry = (
    row: ReplyLaterRow & { readonly target: MessageId },
    summary: MessageSummary,
    members: ReadonlyArray<MessageId>,
    snoozedUntil: IsoDateTime | null,
  ): ReplyLaterEntry => ({
    id: row.id,
    accountId: row.accountId,
    addedAt: row.addedAt,
    messageId: row.target,
    subject: summary.subject,
    from: summary.from,
    date: summary.date,
    snippet: summary.snippet,
    unread: !summary.flags.seen,
    messageIds: members.includes(row.target) ? members : [row.target, ...members],
    snoozedUntil,
    draft:
      row.draft === null
        ? null
        : {
            status: row.draft.status,
            text: row.draft.text,
            error: row.draft.error,
            provider: row.draft.provider,
            updatedAt: row.draft.updatedAt,
            stale:
              row.draft.status === "ready" &&
              row.draft.draftFor !== null &&
              row.draft.draftFor !== row.targetHeader,
          },
  });

  const list = Effect.gen(function* () {
    const rows = yield* entries.rows;
    if (rows.length === 0) return [] as ReadonlyArray<ReplyLaterEntry>;
    const hideScreened = (yield* settings.get).screener.enabled;
    const visible = yield* store.listMessages({ _tag: "replyLater" }, 5000, { hideScreened });
    const byId = new Map(visible.map((message) => [message.summary.id, message.summary]));
    const snoozes = new Map(
      (yield* store.listSnoozes).map((entry) => [entry.messageId, entry.until] as const),
    );
    const snoozed = yield* store.getMessages(
      rows.flatMap((row) =>
        row.target !== null && !byId.has(row.target) && snoozes.has(row.target) ? [row.target] : [],
      ),
    );
    const snoozedById = new Map(snoozed.map((message) => [message.summary.id, message.summary]));
    const members = yield* entries.members;
    return rows.flatMap((row): ReadonlyArray<ReplyLaterEntry> => {
      if (row.target === null) return [];
      const target = row.target;
      const summary = byId.get(target) ?? snoozedById.get(target);
      if (summary === undefined) return [];
      return [
        toEntry(
          { ...row, target },
          summary,
          members.get(row.id) ?? [],
          byId.has(target) ? null : (snoozes.get(target) ?? null),
        ),
      ];
    });
  }).pipe(Effect.withSpan("ReplyLater.list"));

  return { add, remove, list, check, changed, prepare, write, watchSent };
});

export class ReplyLater extends Context.Service<ReplyLater, Effect.Success<typeof make>>()(
  "kinglet/mail/ReplyLater",
) {
  static readonly layer = Layer.effect(ReplyLater, make);
}
