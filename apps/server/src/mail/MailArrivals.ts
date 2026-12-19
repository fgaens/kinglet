import {
  type AccountId,
  type AppNotification,
  type DeliveryHealth,
  type DeliveryHold,
  type IsoDateTime,
  type MailboxId,
  type MessageId,
  type MessageTriage,
  type NewMailItem,
  type RunOutcome,
  type ThreadId,
} from "@kinglet/contracts";
import { Context, Duration, Effect, Layer, PubSub, Semaphore, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { newMailVerdict, smartVerdict } from "../notifications/newMailPolicy.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailStore, type StoredMessage } from "./MailStore.ts";
import { SenderStore } from "./SenderStore.ts";

export const DELIVERY_DEADLINE: Duration.Input = "60 seconds";
export const SMART_TIMEOUT: Duration.Input = DELIVERY_DEADLINE;
export const STALE_AFTER: Duration.Input = "5 minutes";
export const RETRY_AFTER: Duration.Input = "5 seconds";

export interface DeliveryTimesShape {
  readonly deadline: Duration.Input;
  readonly staleAfter: Duration.Input;
  readonly smartTimeout: Duration.Input;
  readonly retryAfter: Duration.Input;
}

export class DeliveryTimes extends Context.Reference<DeliveryTimesShape>(
  "kinglet/mail/DeliveryTimes",
  {
    defaultValue: () => ({
      deadline: DELIVERY_DEADLINE,
      staleAfter: STALE_AFTER,
      smartTimeout: SMART_TIMEOUT,
      retryAfter: RETRY_AFTER,
    }),
  },
) {}

export type ArrivalProcessing = "waiting" | "job" | "done";
export type JobOutcome = RunOutcome | "unknown" | "expired";
export type ReleaseReason = "immediate" | "processed" | "deadline" | "reset";
export type AlertState = "pending" | "announce" | "quiet";
export type QuietReason = "moved" | "snoozed" | "read" | "policy" | "stale" | "duplicate" | "reset";

interface ArrivalRow {
  readonly id: string;
  readonly account_id: string;
  readonly mailbox_id: string;
  readonly uid_validity: string;
  readonly uid: number;
  readonly message_id: string | null;
  readonly message_id_header: string | null;
  readonly stored_at: string;
  readonly deadline_at: string;
  readonly processing: string;
  readonly job_id: string | null;
  readonly thread_id: string | null;
  readonly job_outcome: string | null;
  readonly processed_at: string | null;
  readonly released_at: string | null;
  readonly release_reason: string | null;
  readonly hold: string | null;
  readonly alert: string;
  readonly quiet_reason: string | null;
  readonly moved_by_job: number;
  readonly catch_up: number;
}

export interface Arrival {
  readonly id: string;
  readonly accountId: AccountId;
  readonly mailboxId: MailboxId;
  readonly uidValidity: string;
  readonly uid: number;
  readonly messageId: MessageId | null;
  readonly messageIdHeader: string | null;
  readonly storedAt: IsoDateTime;
  readonly deadlineAt: IsoDateTime;
  readonly processing: ArrivalProcessing;
  readonly jobId: string | null;
  readonly threadId: ThreadId | null;
  readonly jobOutcome: JobOutcome | null;
  readonly processedAt: IsoDateTime | null;
  readonly releasedAt: IsoDateTime | null;
  readonly releaseReason: ReleaseReason | null;
  readonly hold: DeliveryHold | null;
  readonly alert: AlertState;
  readonly quietReason: QuietReason | null;
  readonly movedByJob: boolean;
  readonly catchUp: boolean;
}

const toArrival = (row: ArrivalRow): Arrival => ({
  id: row.id,
  accountId: row.account_id as AccountId,
  mailboxId: row.mailbox_id as MailboxId,
  uidValidity: row.uid_validity,
  uid: row.uid,
  messageId: row.message_id as MessageId | null,
  messageIdHeader: row.message_id_header,
  storedAt: row.stored_at as IsoDateTime,
  deadlineAt: row.deadline_at as IsoDateTime,
  processing: row.processing as ArrivalProcessing,
  jobId: row.job_id,
  threadId: row.thread_id as ThreadId | null,
  jobOutcome: row.job_outcome as JobOutcome | null,
  processedAt: row.processed_at as IsoDateTime | null,
  releasedAt: row.released_at as IsoDateTime | null,
  releaseReason: row.release_reason as ReleaseReason | null,
  hold: row.hold as DeliveryHold | null,
  alert: row.alert as AlertState,
  quietReason: row.quiet_reason as QuietReason | null,
  movedByJob: row.moved_by_job === 1,
  catchUp: row.catch_up === 1,
});

export interface WaitingArrival {
  readonly id: string;
  readonly mailboxId: MailboxId;
  readonly uidValidity: string;
  readonly uid: number;
  readonly message: StoredMessage | null;
  readonly handled: boolean;
  readonly automationUid: number | null;
  readonly mailboxUidValidity: string | null;
}

export interface Announcement {
  readonly arrivalId: string;
  readonly item: NewMailItem;
}

export interface MovedMessage {
  readonly id: MessageId;
  readonly mailboxId: MailboxId;
  readonly messageIdHeader: string | null;
}

export interface Settled {
  readonly items: ReadonlyArray<Announcement>;
  readonly accounts: ReadonlySet<AccountId>;
  readonly undecided: ReadonlyArray<Arrival>;
}

export interface DecideOptions {
  readonly labels?: ReadonlyMap<MessageId, MessageTriage>;
  readonly final?: boolean;
}

export const nothingSettled: Settled = { items: [], accounts: new Set(), undecided: [] };

export const mergeSettled = (...all: ReadonlyArray<Settled>): Settled => ({
  items: all.flatMap((entry) => entry.items),
  accounts: new Set(all.flatMap((entry) => [...entry.accounts])),
  undecided: all.flatMap((entry) => entry.undecided),
});

const iso = (date: Date) => date.toISOString() as IsoDateTime;

const WEEK_MILLIS = 7 * 24 * 60 * 60 * 1000;

const median = (sorted: ReadonlyArray<number>) => {
  const middle = sorted.slice(
    Math.floor((sorted.length - 1) / 2),
    Math.floor(sorted.length / 2) + 1,
  );
  if (middle.length === 0) return null;
  const value = middle.reduce((sum, seconds) => sum + seconds, 0) / middle.length;
  return Math.round(value * 10) / 10;
};

const senderOf = (message: StoredMessage) => {
  const sender = message.summary.from[0];
  if (sender === undefined) return "Unknown sender";
  return sender.name.trim() === "" ? sender.address : sender.name;
};

export const toNewMailItem = (
  message: StoredMessage,
  reason: string | null = null,
): NewMailItem => ({
  messageId: message.summary.id,
  accountId: message.summary.accountId,
  from: senderOf(message),
  subject: message.summary.subject,
  reason: reason === null || reason.trim() === "" ? null : reason,
});

interface Decision {
  readonly arrival: Arrival;
  readonly alert: "announce" | "quiet";
  readonly reason: QuietReason | null;
  readonly item: NewMailItem | null;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* MailStore;
  const senders = yield* SenderStore;
  const settings = yield* ServerSettingsStore;
  const events = yield* MailEvents;
  const times = yield* DeliveryTimes;
  const pubsub = yield* PubSub.sliding<AppNotification>(256);
  const announcing = Semaphore.makeUnsafe(1);
  const staleMillis = Duration.toMillis(times.staleAfter);
  const deadlineMillis = Duration.toMillis(times.deadline);

  const byIds = (ids: ReadonlyArray<string>) =>
    ids.length === 0
      ? Effect.succeed<ReadonlyArray<Arrival>>([])
      : sql<ArrivalRow>`SELECT * FROM mail_arrivals WHERE ${sql.in("id", ids)}
          ORDER BY stored_at, uid, id`.pipe(Effect.map((rows) => rows.map(toArrival)));

  const located = (ids: ReadonlyArray<string>) =>
    sql<{ readonly arrival_id: string; readonly id: string }>`
      SELECT a.id AS arrival_id, m.id FROM mail_arrivals a
      JOIN messages m ON m.mailbox_id = a.mailbox_id AND m.found = 0
        AND (m.id = a.message_id OR (a.message_id_header IS NOT NULL AND m.message_id = a.message_id_header))
      WHERE ${sql.in("a.id", ids)}
      ORDER BY m.id = a.message_id DESC
    `.pipe(
      Effect.map((rows) => {
        const found = new Map<string, MessageId>();
        for (const row of rows)
          if (!found.has(row.arrival_id)) found.set(row.arrival_id, row.id as MessageId);
        return found;
      }),
    );

  const snoozedAmong = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed(new Set<MessageId>())
      : sql<{ readonly message_id: string }>`
          SELECT message_id FROM message_snoozes WHERE ${sql.in("message_id", ids)}
        `.pipe(Effect.map((rows) => new Set(rows.map((row) => row.message_id as MessageId))));

  const announcedHeaders = (headers: ReadonlyArray<string>, since: IsoDateTime) =>
    headers.length === 0
      ? Effect.succeed(new Set<string>())
      : sql<{ readonly message_id_header: string }>`
          SELECT DISTINCT message_id_header FROM mail_arrivals
          WHERE alert = 'announce' AND stored_at >= ${since} AND ${sql.in("message_id_header", headers)}
        `.pipe(Effect.map((rows) => new Set(rows.map((row) => row.message_id_header))));

  const decideAlert = Effect.fn("MailArrivals.decideAlert")(function* (
    ids: ReadonlyArray<string>,
    options: DecideOptions = {},
  ) {
    const arrivals = (yield* byIds(ids)).filter((arrival) => arrival.alert === "pending");
    if (arrivals.length === 0) return { items: [], undecided: [] as ReadonlyArray<Arrival> };
    const nowMillis = Date.now();
    const current = yield* located(arrivals.map((arrival) => arrival.id));
    const messageIds = [...new Set(current.values())];
    const messages = new Map(
      (yield* store.getMessages(messageIds)).map(
        (message) => [message.summary.id, message] as const,
      ),
    );
    const snoozed = yield* snoozedAmong(messageIds);
    const muted = new Set((yield* store.mutedInboxMessages).map((match) => match.id));
    const configured = yield* settings.get;
    const hidden = configured.screener.enabled
      ? yield* senders.hiddenAmong(messageIds)
      : new Set<MessageId>();
    const watched = new Set((yield* store.watchedAmong(messageIds)).map((match) => match.id));
    const routing = yield* senders.routingAmong(messageIds);
    const labels = yield* store.triageAmong(messageIds);
    const claimed = new Set(
      yield* announcedHeaders(
        arrivals.flatMap((arrival) =>
          arrival.messageIdHeader === null ? [] : [arrival.messageIdHeader],
        ),
        iso(new Date(nowMillis - staleMillis)),
      ),
    );
    const policy = configured.notifications.newMail;
    const decisions: Array<Decision> = [];
    const undecided: Array<Arrival> = [];
    const quiet = (arrival: Arrival, reason: QuietReason) =>
      decisions.push({ arrival, alert: "quiet", reason, item: null });
    for (const arrival of arrivals) {
      if (arrival.releaseReason === "reset") {
        quiet(arrival, "reset");
        continue;
      }
      if (arrival.catchUp || nowMillis - Date.parse(arrival.storedAt) > staleMillis) {
        quiet(arrival, "stale");
        continue;
      }
      const messageId = current.get(arrival.id);
      const message = messageId === undefined ? undefined : messages.get(messageId);
      if (messageId === undefined || message === undefined) {
        quiet(arrival, "moved");
        continue;
      }
      if (snoozed.has(messageId)) {
        quiet(arrival, "snoozed");
        continue;
      }
      if (message.summary.flags.seen) {
        quiet(arrival, "read");
        continue;
      }
      const header = arrival.messageIdHeader;
      if (header !== null && claimed.has(header)) {
        quiet(arrival, "duplicate");
        continue;
      }
      if (header !== null) claimed.add(header);
      const route = routing.get(messageId);
      const verdict = newMailVerdict(policy, {
        destination: route?.destination ?? "imbox",
        preference: route?.notify ?? "default",
        screenedOut: hidden.has(messageId),
        muted: muted.has(messageId),
        watched: watched.has(messageId),
      });
      if (verdict === "skip") {
        quiet(arrival, "policy");
        continue;
      }
      if (verdict === "notify") {
        decisions.push({
          arrival,
          alert: "announce",
          reason: null,
          item: toNewMailItem(message),
        });
        continue;
      }
      const label = options.labels?.get(messageId) ?? labels.get(messageId);
      if (label !== undefined) {
        if (smartVerdict(label.category) === "skip") quiet(arrival, "policy");
        else
          decisions.push({
            arrival,
            alert: "announce",
            reason: null,
            item: toNewMailItem(message, label.reason),
          });
        continue;
      }
      if (
        options.final !== true &&
        arrival.releaseReason === "immediate" &&
        Date.parse(arrival.deadlineAt) > nowMillis
      ) {
        if (header !== null) claimed.delete(header);
        undecided.push(arrival);
        continue;
      }
      decisions.push({ arrival, alert: "announce", reason: null, item: toNewMailItem(message) });
    }
    const items: Array<Announcement> = [];
    for (const decision of decisions) {
      const written = yield* sql<{ readonly id: string }>`
        UPDATE mail_arrivals SET alert = ${decision.alert}, quiet_reason = ${decision.reason}
        WHERE id = ${decision.arrival.id} AND alert = 'pending' RETURNING id
      `;
      if (written.length > 0 && decision.item !== null)
        items.push({ arrivalId: decision.arrival.id, item: decision.item });
    }
    return { items, undecided: undecided as ReadonlyArray<Arrival> };
  });

  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(Effect.orDie);

  const releaseProcessed = (ids: ReadonlyArray<string>, at: IsoDateTime) =>
    ids.length === 0
      ? Effect.succeed<ReadonlyArray<{ readonly id: string; readonly account_id: string }>>([])
      : sql<{ readonly id: string; readonly account_id: string }>`
          UPDATE mail_arrivals SET released_at = ${at}, release_reason = 'processed'
          WHERE ${sql.in("id", ids)} AND released_at IS NULL RETURNING id, account_id
        `;

  const settleReleased = (
    released: ReadonlyArray<{ readonly id: string; readonly account_id: string }>,
    changed: ReadonlyArray<{ readonly account_id: string }>,
    options: DecideOptions = {},
  ) =>
    Effect.gen(function* () {
      const decided = yield* decideAlert(
        released.map((row) => row.id),
        options,
      );
      return {
        items: decided.items,
        accounts: new Set(
          [...released, ...changed].map((row) => row.account_id as AccountId),
        ) as ReadonlySet<AccountId>,
        undecided: decided.undecided,
      } satisfies Settled;
    });

  const toJob = (jobId: string, threadId: ThreadId, messageIds: ReadonlyArray<MessageId>) =>
    messageIds.length === 0
      ? Effect.succeed(0)
      : sql<{ readonly id: string }>`
          UPDATE mail_arrivals SET processing = 'job', job_id = ${jobId}, thread_id = ${threadId}
          WHERE processing = 'waiting' AND ${sql.in("message_id", messageIds)} RETURNING id
        `.pipe(
          Effect.map((rows) => rows.length),
          Effect.orDie,
        );

  const finishThrough = (mailboxId: MailboxId, uidValidity: string | null, uid: number) =>
    transaction(
      Effect.gen(function* () {
        if (uidValidity === null) return nothingSettled;
        const at = iso(new Date());
        const done = yield* sql<{ readonly id: string; readonly account_id: string }>`
          UPDATE mail_arrivals SET processing = 'done', processed_at = ${at}
          WHERE mailbox_id = ${mailboxId} AND uid_validity = ${uidValidity} AND uid <= ${uid}
            AND processing = 'waiting'
          RETURNING id, account_id
        `;
        const released = yield* releaseProcessed(
          done.map((row) => row.id),
          at,
        );
        return yield* settleReleased(released, done);
      }),
    );

  const admit = (ids: ReadonlyArray<string>) =>
    transaction(
      Effect.gen(function* () {
        if (ids.length === 0) return nothingSettled;
        const at = iso(new Date());
        const done = yield* sql<{ readonly id: string; readonly account_id: string }>`
          UPDATE mail_arrivals SET processing = 'done', processed_at = ${at}
          WHERE ${sql.in("id", ids)} AND processing = 'waiting'
          RETURNING id, account_id
        `;
        const released = yield* releaseProcessed(
          done.map((row) => row.id),
          at,
        );
        return yield* settleReleased(released, done);
      }),
    );

  const endJob = (jobId: string, outcome: JobOutcome) =>
    transaction(
      Effect.gen(function* () {
        const at = iso(new Date());
        const done = yield* sql<{ readonly id: string; readonly account_id: string }>`
          UPDATE mail_arrivals SET processing = 'done', job_outcome = ${outcome},
            processed_at = ${at}
          WHERE processing = 'job' AND job_id = ${jobId}
          RETURNING id, account_id
        `;
        const released = yield* releaseProcessed(
          done.map((row) => row.id),
          at,
        );
        return yield* settleReleased(released, done);
      }),
    );

  const releaseAtDeadline = (
    holds: ReadonlyArray<{ readonly id: string; readonly hold: DeliveryHold }>,
  ) =>
    transaction(
      Effect.gen(function* () {
        const at = iso(new Date());
        const released: Array<{ readonly id: string; readonly account_id: string }> = [];
        for (const entry of holds) {
          const rows = yield* sql<{ readonly id: string; readonly account_id: string }>`
            UPDATE mail_arrivals SET released_at = ${at}, release_reason = 'deadline',
              hold = ${entry.hold}
            WHERE id = ${entry.id} AND released_at IS NULL AND deadline_at <= ${at}
            RETURNING id, account_id
          `;
          released.push(...rows);
        }
        return yield* settleReleased(released, [], { final: true });
      }),
    );

  const decidePending = (ids: ReadonlyArray<string>, options: DecideOptions = {}) =>
    transaction(
      Effect.gen(function* () {
        const decided = yield* decideAlert(ids, options);
        return { items: decided.items, accounts: new Set(), undecided: decided.undecided };
      }),
    ) as Effect.Effect<Settled>;

  const reset = (mailboxId: MailboxId) =>
    transaction(
      Effect.gen(function* () {
        const at = iso(new Date());
        const released = yield* sql<{ readonly id: string; readonly account_id: string }>`
          UPDATE mail_arrivals SET released_at = ${at}, release_reason = 'reset'
          WHERE mailbox_id = ${mailboxId} AND released_at IS NULL
          RETURNING id, account_id
        `;
        return yield* settleReleased(released, []);
      }),
    );

  const expireJobs = (cutoff: IsoDateTime) =>
    sql<{ readonly account_id: string }>`
      UPDATE mail_arrivals SET processing = 'done', job_outcome = 'expired'
      WHERE processing = 'job' AND stored_at <= ${cutoff}
      RETURNING account_id
    `.pipe(
      Effect.map((rows): Settled => ({
        items: [],
        accounts: new Set(rows.map((row) => row.account_id as AccountId)),
        undecided: [],
      })),
      Effect.orDie,
    );

  const prune = (cutoff: IsoDateTime) =>
    sql`
      DELETE FROM mail_arrivals
      WHERE stored_at <= ${cutoff} AND processing = 'done' AND alert != 'pending'
        AND released_at IS NOT NULL
    `.pipe(Effect.asVoid, Effect.orDie);

  const waitingOf = (accountId: AccountId) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        readonly id: string;
        readonly mailbox_id: string;
        readonly uid_validity: string;
        readonly uid: number;
        readonly message_id: string | null;
        readonly handled: number;
        readonly automation_uid: number | null;
        readonly mailbox_validity: string | null;
      }>`
        SELECT a.id, a.mailbox_id, a.uid_validity, a.uid, a.message_id,
          EXISTS (
            SELECT 1 FROM messages m JOIN automation_handled h
              ON h.account_id = m.account_id AND h.message_id_header = m.message_id
            WHERE m.id = a.message_id
          ) AS handled,
          b.automation_uid, b.uid_validity AS mailbox_validity
        FROM mail_arrivals a LEFT JOIN mailboxes b ON b.id = a.mailbox_id
        WHERE a.account_id = ${accountId} AND a.processing = 'waiting'
        ORDER BY a.uid
      `;
      const messages = new Map(
        (yield* store.getMessages(
          rows.flatMap((row) => (row.message_id === null ? [] : [row.message_id as MessageId])),
        )).map((message) => [message.summary.id, message] as const),
      );
      return rows.map((row): WaitingArrival => ({
        id: row.id,
        mailboxId: row.mailbox_id as MailboxId,
        uidValidity: row.uid_validity,
        uid: row.uid,
        message:
          row.message_id === null ? null : (messages.get(row.message_id as MessageId) ?? null),
        handled: row.handled === 1,
        automationUid: row.automation_uid,
        mailboxUidValidity: row.mailbox_validity,
      }));
    }).pipe(Effect.orDie);

  const pendingAlerts = (accountId?: AccountId) =>
    (accountId === undefined
      ? sql<ArrivalRow>`SELECT * FROM mail_arrivals
          WHERE alert = 'pending' AND released_at IS NOT NULL ORDER BY stored_at, uid, id`
      : sql<ArrivalRow>`SELECT * FROM mail_arrivals
          WHERE account_id = ${accountId} AND alert = 'pending' AND released_at IS NOT NULL
          ORDER BY stored_at, uid, id`
    ).pipe(
      Effect.map((rows) => rows.map(toArrival)),
      Effect.orDie,
    );

  const unsettled = (accountId: AccountId) =>
    sql<ArrivalRow>`SELECT * FROM mail_arrivals
      WHERE account_id = ${accountId} AND (alert = 'pending' OR processing = 'waiting')
      ORDER BY stored_at, uid, id`.pipe(
      Effect.map((rows) => rows.map(toArrival)),
      Effect.orDie,
    );

  const dueUnreleased = (at: IsoDateTime) =>
    sql<ArrivalRow>`SELECT * FROM mail_arrivals
      WHERE released_at IS NULL AND deadline_at <= ${at} ORDER BY stored_at, uid, id`.pipe(
      Effect.map((rows) => rows.map(toArrival)),
      Effect.orDie,
    );

  const dueAlerts = (at: IsoDateTime) =>
    sql<ArrivalRow>`SELECT * FROM mail_arrivals
      WHERE released_at IS NOT NULL AND alert = 'pending' AND deadline_at <= ${at}
      ORDER BY stored_at, uid, id`.pipe(
      Effect.map((rows) => rows.map(toArrival)),
      Effect.orDie,
    );

  const openJobs = sql<ArrivalRow>`SELECT * FROM mail_arrivals WHERE processing = 'job'
    ORDER BY stored_at, uid, id`.pipe(
    Effect.map((rows) => rows.map(toArrival)),
    Effect.orDie,
  );

  const nextWake = sql<{ readonly deadline: string | null; readonly job: string | null }>`
    SELECT
      (SELECT min(deadline_at) FROM mail_arrivals
        WHERE released_at IS NULL OR alert = 'pending') AS deadline,
      (SELECT min(stored_at) FROM mail_arrivals WHERE processing = 'job') AS job
  `.pipe(
    Effect.map((rows) => ({
      deadline: rows[0]?.deadline ?? null,
      job: rows[0]?.job ?? null,
    })),
    Effect.orDie,
  );

  const movedFor = (arrival: Arrival, moved: ReadonlyArray<MovedMessage>) =>
    moved.find((message) => message.id === arrival.messageId) ??
    moved.find(
      (message) =>
        arrival.messageIdHeader !== null &&
        message.mailboxId === arrival.mailboxId &&
        message.messageIdHeader === arrival.messageIdHeader,
    );

  const markMovedByJob = (jobId: string, moved: ReadonlyArray<MovedMessage>) =>
    moved.length === 0
      ? Effect.succeed<ReadonlyArray<Arrival>>([])
      : announcing
          .withPermits(1)(
            Effect.gen(function* () {
              const job = (yield* sql<ArrivalRow>`SELECT * FROM mail_arrivals
                WHERE job_id = ${jobId} AND moved_by_job = 0`).map(toArrival);
              const matched = new Map(
                job.flatMap((arrival) => {
                  const message = movedFor(arrival, moved);
                  return message === undefined ? [] : [[arrival.id, message.id] as const];
                }),
              );
              if (matched.size === 0) return [] as ReadonlyArray<Arrival>;
              const marked = (yield* sql<ArrivalRow>`UPDATE mail_arrivals SET moved_by_job = 1
                WHERE ${sql.in("id", [...matched.keys()])} AND moved_by_job = 0
                RETURNING *`).map(toArrival);
              const announced = marked.filter((arrival) => arrival.alert === "announce");
              const messageIds = new Set(
                announced.flatMap((arrival) => {
                  const messageId = matched.get(arrival.id);
                  return messageId === undefined ? [] : [messageId];
                }),
              );
              if (messageIds.size > 0)
                yield* PubSub.publish(pubsub, {
                  _tag: "AlertWithdrawn",
                  messageIds: [...messageIds],
                });
              return announced as ReadonlyArray<Arrival>;
            }),
          )
          .pipe(Effect.orDie);

  const list = (accountId?: AccountId) =>
    (accountId === undefined
      ? sql<ArrivalRow>`SELECT * FROM mail_arrivals ORDER BY stored_at, uid, id`
      : sql<ArrivalRow>`SELECT * FROM mail_arrivals WHERE account_id = ${accountId}
          ORDER BY stored_at, uid, id`
    ).pipe(
      Effect.map((rows) => rows.map(toArrival)),
      Effect.orDie,
    );

  const sortingAmong = (messageIds: ReadonlyArray<MessageId>) =>
    messageIds.length === 0
      ? Effect.succeed<ReadonlyArray<Arrival>>([])
      : sql<ArrivalRow>`SELECT * FROM mail_arrivals
          WHERE processing != 'done' AND ${sql.in("message_id", messageIds)}
          ORDER BY stored_at, uid, id`.pipe(
          Effect.map((rows) => rows.map(toArrival)),
          Effect.orDie,
        );

  const whereIs = Effect.fn("MailArrivals.whereIs")(function* (messageId: MessageId) {
    const [row] = yield* sql<ArrivalRow>`SELECT * FROM mail_arrivals WHERE message_id = ${messageId}
      ORDER BY stored_at DESC LIMIT 1`;
    const arrival = row === undefined ? null : toArrival(row);
    const header = arrival?.messageIdHeader ?? null;
    const [copy] = yield* sql<{
      readonly id: string;
      readonly mailbox_id: string;
      readonly name: string;
      readonly role: string | null;
    }>`
      SELECT m.id, m.mailbox_id, b.name, b.role FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
      WHERE m.id = ${messageId} OR (${header !== null && arrival !== null ? sql`m.account_id = ${arrival.accountId} AND m.message_id = ${header}` : sql`0`})
      ORDER BY m.id = ${messageId} DESC, b.role = 'inbox' DESC, m.found, m.date DESC LIMIT 1
    `;
    if (copy === undefined)
      return {
        _tag: "gone",
        accountId: header === null || arrival === null ? null : arrival.accountId,
      } as const;
    if (copy.id === messageId || copy.role === "inbox")
      return { _tag: "found", messageId: copy.id as MessageId } as const;
    return {
      _tag: "moved",
      messageId: copy.id as MessageId,
      mailboxId: copy.mailbox_id as MailboxId,
      mailboxName: copy.name,
      threadId: arrival?.movedByJob === true ? arrival.threadId : null,
    } as const;
  }, Effect.orDie);

  const health = Effect.gen(function* () {
    const since = iso(new Date(Date.now() - WEEK_MILLIS));
    const [now] = yield* sql<{
      readonly pending: number;
      readonly sorting: number;
      readonly last_processed: string | null;
    }>`
      SELECT
        (SELECT count(*) FROM mail_arrivals WHERE released_at IS NULL) AS pending,
        (SELECT count(*) FROM mail_arrivals
          WHERE released_at IS NOT NULL AND processing != 'done') AS sorting,
        (SELECT max(processed_at) FROM mail_arrivals) AS last_processed
    `;
    const [week] = yield* sql<{
      readonly arrivals: number;
      readonly waited: number | null;
      readonly by_deadline: number | null;
      readonly moved: number | null;
    }>`
      SELECT count(*) AS arrivals,
        sum(release_reason IS NULL OR release_reason != 'immediate') AS waited,
        sum(release_reason = 'deadline') AS by_deadline,
        sum(alert = 'announce' AND moved_by_job = 1) AS moved
      FROM mail_arrivals WHERE stored_at >= ${since}
    `;
    const waits = yield* sql<{ readonly seconds: number }>`
      SELECT (julianday(released_at) - julianday(stored_at)) * 86400.0 AS seconds
      FROM mail_arrivals
      WHERE stored_at >= ${since} AND released_at IS NOT NULL AND release_reason != 'immediate'
      ORDER BY seconds
    `;
    return {
      pending: now?.pending ?? 0,
      sorting: now?.sorting ?? 0,
      lastProcessedAt: (now?.last_processed ?? null) as IsoDateTime | null,
      week: {
        arrivals: week?.arrivals ?? 0,
        waited: week?.waited ?? 0,
        byDeadline: week?.by_deadline ?? 0,
        movedAfterAlert: week?.moved ?? 0,
        medianSeconds: median(waits.map((row) => row.seconds)),
      },
    } satisfies DeliveryHealth;
  }).pipe(Effect.orDie);

  const movedAmong = (ids: ReadonlyArray<string>) =>
    ids.length === 0
      ? Effect.succeed(new Set<string>())
      : sql<{ readonly id: string }>`
          SELECT id FROM mail_arrivals WHERE moved_by_job = 1 AND ${sql.in("id", ids)}
        `.pipe(Effect.map((rows) => new Set(rows.map((row) => row.id))));

  const publish = (settled: Settled) =>
    Effect.gen(function* () {
      yield* announcing
        .withPermits(1)(
          Effect.gen(function* () {
            const moved = yield* movedAmong(settled.items.map((entry) => entry.arrivalId));
            const messages = settled.items.flatMap((entry) =>
              moved.has(entry.arrivalId) ? [] : [entry.item],
            );
            if (messages.length > 0) yield* PubSub.publish(pubsub, { _tag: "NewMail", messages });
          }),
        )
        .pipe(Effect.orDie);
      for (const accountId of settled.accounts)
        yield* events.publish({ _tag: "DeliveryChanged", accountId });
    });

  return {
    deadlineMillis,
    get: (ids: ReadonlyArray<string>) => byIds(ids).pipe(Effect.orDie),
    sortingAmong,
    whereIs,
    health,
    toJob,
    finishThrough,
    admit,
    endJob,
    releaseAtDeadline,
    decidePending,
    reset,
    expireJobs,
    prune,
    waitingOf,
    pendingAlerts,
    unsettled,
    dueUnreleased,
    dueAlerts,
    openJobs,
    nextWake,
    markMovedByJob,
    list,
    publish,
    announcements: Stream.fromPubSub(pubsub),
  };
});

export class MailArrivals extends Context.Service<MailArrivals, Effect.Success<typeof make>>()(
  "kinglet/mail/MailArrivals",
) {
  static readonly layer = Layer.effect(MailArrivals, make);
}
