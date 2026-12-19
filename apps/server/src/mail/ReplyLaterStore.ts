import type {
  AccountId,
  AgentProviderKind,
  IsoDateTime,
  MessageId,
  ReplyDraftStatus,
  ReplyLaterId,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

export interface ReplyLaterRow {
  readonly id: ReplyLaterId;
  readonly accountId: AccountId;
  readonly subject: string;
  readonly fromName: string;
  readonly fromAddress: string;
  readonly addedAt: IsoDateTime;
  readonly target: MessageId | null;
  readonly targetHeader: string | null;
  readonly draft: {
    readonly status: ReplyDraftStatus;
    readonly text: string;
    readonly error: string | null;
    readonly provider: AgentProviderKind;
    readonly draftFor: string | null;
    readonly updatedAt: IsoDateTime;
  } | null;
}

export interface NewReplyLater {
  readonly id: ReplyLaterId;
  readonly accountId: AccountId;
  readonly subject: string;
  readonly fromName: string;
  readonly fromAddress: string;
  readonly addedAt: IsoDateTime;
}

export interface DraftResult {
  readonly status: "ready" | "failed";
  readonly text: string;
  readonly error: string | null;
  readonly draftFor: string | null;
  readonly at: IsoDateTime;
}

interface Row {
  readonly id: string;
  readonly account_id: string;
  readonly subject: string;
  readonly from_name: string;
  readonly from_address: string;
  readonly added_at: string;
  readonly draft_status: string | null;
  readonly draft_text: string | null;
  readonly draft_error: string | null;
  readonly draft_provider: string | null;
  readonly draft_for: string | null;
  readonly draft_updated_at: string | null;
  readonly target: string | null;
  readonly target_header: string | null;
}

const toRow = (row: Row): ReplyLaterRow => ({
  id: row.id as ReplyLaterId,
  accountId: row.account_id as AccountId,
  subject: row.subject,
  fromName: row.from_name,
  fromAddress: row.from_address,
  addedAt: row.added_at as IsoDateTime,
  target: row.target as MessageId | null,
  targetHeader: row.target_header,
  draft:
    row.draft_status === null || row.draft_provider === null
      ? null
      : {
          status: row.draft_status as ReplyDraftStatus,
          text: row.draft_text ?? "",
          error: row.draft_error,
          provider: row.draft_provider as AgentProviderKind,
          draftFor: row.draft_for,
          updatedAt: (row.draft_updated_at ?? row.added_at) as IsoDateTime,
        },
});

export const conversationHeaders = (
  message: { readonly messageIdHeader: string | null; readonly inReplyTo: string | null },
  references: ReadonlyArray<string>,
) => [
  ...new Set(
    [message.messageIdHeader, message.inReplyTo, ...references].filter(
      (value): value is string => value !== null && value.trim() !== "",
    ),
  ),
];

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orDie = Effect.orDie;

  const targets = sql`
    SELECT r.*, r.rowid AS seq, (
      SELECT t.id FROM messages t JOIN mailboxes tb ON tb.id = t.mailbox_id
      WHERE t.account_id = r.account_id
        AND tb.role NOT IN ('sent', 'drafts', 'trash', 'junk')
        AND t.message_id IN (
          SELECT x.message_id_header FROM reply_later_message_ids x WHERE x.entry_id = r.id
        )
      ORDER BY t.date DESC, t.uid DESC LIMIT 1
    ) AS target
    FROM reply_later r
  `;

  const rows = sql<Row>`
    SELECT e.*, tm.message_id AS target_header FROM (${targets}) e
    LEFT JOIN messages tm ON tm.id = e.target
    ORDER BY e.added_at, e.seq
  `.pipe(
    Effect.map((list) => list.map(toRow)),
    orDie,
  );

  const getRow = (id: ReplyLaterId) =>
    sql<Row>`
      SELECT e.*, tm.message_id AS target_header FROM (${targets}) e
      LEFT JOIN messages tm ON tm.id = e.target
      WHERE e.id = ${id}
    `.pipe(
      Effect.map((list) => Option.map(Option.fromNullishOr(list[0]), toRow)),
      orDie,
    );

  const members = sql<{ readonly entry_id: string; readonly id: string }>`
    SELECT DISTINCT x.entry_id, m.id FROM reply_later_message_ids x
    JOIN reply_later r ON r.id = x.entry_id
    JOIN messages m ON m.account_id = r.account_id AND m.message_id = x.message_id_header
  `.pipe(
    Effect.map((list) => {
      const byEntry = new Map<ReplyLaterId, Array<MessageId>>();
      for (const link of list) {
        const id = link.entry_id as ReplyLaterId;
        const entries = byEntry.get(id) ?? [];
        entries.push(link.id as MessageId);
        byEntry.set(id, entries);
      }
      return byEntry;
    }),
    orDie,
  );

  const findEntry = (accountId: AccountId, headers: ReadonlyArray<string>) =>
    headers.length === 0
      ? Effect.succeed(Option.none<ReplyLaterId>())
      : sql<{ readonly id: string }>`
          SELECT r.id FROM reply_later r JOIN reply_later_message_ids x ON x.entry_id = r.id
          WHERE r.account_id = ${accountId} AND ${sql.in("x.message_id_header", headers)}
          ORDER BY r.added_at LIMIT 1
        `.pipe(
          Effect.map((list) =>
            Option.map(Option.fromNullishOr(list[0]), (row) => row.id as ReplyLaterId),
          ),
          orDie,
        );

  const insertEntry = (entry: NewReplyLater) =>
    sql`INSERT INTO reply_later ${sql.insert({
      id: entry.id,
      account_id: entry.accountId,
      subject: entry.subject,
      from_name: entry.fromName,
      from_address: entry.fromAddress,
      added_at: entry.addedAt,
    })}`.pipe(Effect.asVoid, orDie);

  const addHeaders = (id: ReplyLaterId, headers: ReadonlyArray<string>) =>
    Effect.forEach(
      headers,
      (header) => sql`
        INSERT INTO reply_later_message_ids (entry_id, message_id_header)
        VALUES (${id}, ${header}) ON CONFLICT DO NOTHING
      `,
      { discard: true },
    ).pipe(orDie);

  const deleteEntries = (ids: ReadonlyArray<ReplyLaterId>) =>
    ids.length === 0
      ? Effect.succeed(0)
      : sql
          .withTransaction(
            Effect.gen(function* () {
              const found = yield* sql<{ readonly id: string }>`
                SELECT id FROM reply_later WHERE ${sql.in("id", ids)}
              `;
              if (found.length > 0) {
                yield* sql`DELETE FROM reply_later WHERE ${sql.in(
                  "id",
                  found.map((row) => row.id),
                )}`;
              }
              return found.length;
            }),
          )
          .pipe(orDie);

  const removeForReply = (accountId: AccountId, headers: ReadonlyArray<string>) =>
    headers.length === 0
      ? Effect.succeed(0)
      : sql
          .withTransaction(
            Effect.gen(function* () {
              const found = yield* sql<{ readonly id: string }>`
                SELECT DISTINCT r.id FROM reply_later r
                JOIN reply_later_message_ids x ON x.entry_id = r.id
                WHERE r.account_id = ${accountId} AND ${sql.in("x.message_id_header", headers)}
              `;
              if (found.length > 0) {
                yield* sql`DELETE FROM reply_later WHERE ${sql.in(
                  "id",
                  found.map((row) => row.id),
                )}`;
              }
              return found.length;
            }),
          )
          .pipe(orDie);

  const countHeaders = sql<{ readonly n: number }>`
    SELECT count(*) AS n FROM reply_later_message_ids
  `.pipe(Effect.map((list) => list[0]?.n ?? 0));

  const refersToEntry = sql`EXISTS (
    SELECT 1 FROM reply_later_message_ids x WHERE x.entry_id = r.id AND (
      x.message_id_header = m.in_reply_to
      OR instr(coalesce(mb.references_json, ''), json_quote(x.message_id_header)) > 0
    )
  )`;

  const extendHeaders = sql
    .withTransaction(
      Effect.gen(function* () {
        const before = yield* countHeaders;
        yield* sql`
          INSERT OR IGNORE INTO reply_later_message_ids (entry_id, message_id_header)
          SELECT DISTINCT r.id, m.message_id FROM reply_later r
          JOIN messages m ON m.account_id = r.account_id
          LEFT JOIN message_bodies mb ON mb.message_id = m.id
          WHERE m.message_id IS NOT NULL AND ${refersToEntry}
        `;
        yield* sql`
          INSERT OR IGNORE INTO reply_later_message_ids (entry_id, message_id_header)
          SELECT DISTINCT r.id, m.in_reply_to FROM reply_later r
          JOIN messages m ON m.account_id = r.account_id
          LEFT JOIN message_bodies mb ON mb.message_id = m.id
          WHERE m.in_reply_to IS NOT NULL AND EXISTS (
            SELECT 1 FROM reply_later_message_ids x
            WHERE x.entry_id = r.id AND x.message_id_header = m.message_id
          )
        `;
        return (yield* countHeaders) - before;
      }),
    )
    .pipe(orDie);

  const removeRepliedInSent = sql
    .withTransaction(
      Effect.gen(function* () {
        const found = yield* sql<{ readonly id: string }>`
          SELECT DISTINCT r.id FROM reply_later r
          JOIN messages m ON m.account_id = r.account_id
          JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'sent'
          LEFT JOIN message_bodies mb ON mb.message_id = m.id
          WHERE m.date > r.added_at AND m.found = 0 AND ${refersToEntry}
        `;
        if (found.length > 0) {
          yield* sql`DELETE FROM reply_later WHERE ${sql.in(
            "id",
            found.map((row) => row.id),
          )}`;
        }
        return found.length;
      }),
    )
    .pipe(orDie);

  const setDraftPending = (
    ids: ReadonlyArray<ReplyLaterId>,
    provider: AgentProviderKind,
    at: IsoDateTime,
  ) =>
    ids.length === 0
      ? Effect.void
      : sql`
          UPDATE reply_later SET draft_status = 'pending', draft_text = '', draft_error = NULL,
            draft_provider = ${provider}, draft_for = NULL, draft_updated_at = ${at}, draft_auto = 0
          WHERE ${sql.in("id", ids)}
        `.pipe(Effect.asVoid, orDie);

  const setAutoDraftPending = (id: ReplyLaterId, provider: AgentProviderKind, at: IsoDateTime) =>
    sql<{ readonly id: string }>`
      UPDATE reply_later SET draft_status = 'pending', draft_text = '', draft_error = NULL,
        draft_provider = ${provider}, draft_for = NULL, draft_updated_at = ${at}, draft_auto = 1
      WHERE id = ${id} AND draft_status IS NOT 'pending'
      RETURNING id
    `.pipe(
      Effect.map((rows) => rows.length > 0),
      orDie,
    );

  const clearAutoDrafts = (ids: ReadonlyArray<ReplyLaterId>) =>
    ids.length === 0
      ? Effect.void
      : sql`
          UPDATE reply_later SET draft_status = NULL, draft_text = NULL, draft_error = NULL,
            draft_provider = NULL, draft_for = NULL, draft_updated_at = NULL, draft_auto = 0
          WHERE ${sql.in("id", ids)} AND draft_status = 'pending' AND draft_auto = 1
        `.pipe(Effect.asVoid, orDie);

  const deleteAutoDraftEntries = (ids: ReadonlyArray<ReplyLaterId>) =>
    ids.length === 0
      ? Effect.void
      : sql`
          DELETE FROM reply_later
          WHERE ${sql.in("id", ids)} AND draft_status = 'pending' AND draft_auto = 1
        `.pipe(Effect.asVoid, orDie);

  const pendingDrafts = sql<{
    readonly id: string;
    readonly draft_provider: string;
    readonly draft_auto: number;
  }>`
    SELECT id, draft_provider, draft_auto FROM reply_later
    WHERE draft_status = 'pending' AND draft_provider IS NOT NULL
    ORDER BY draft_updated_at, rowid
  `.pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        id: row.id as ReplyLaterId,
        provider: row.draft_provider as AgentProviderKind,
        auto: row.draft_auto === 1,
      })),
    ),
    orDie,
  );

  const setDraftResult = (id: ReplyLaterId, result: DraftResult) =>
    Effect.gen(function* () {
      const pending = yield* sql<{ readonly n: number }>`
        SELECT count(*) AS n FROM reply_later WHERE id = ${id} AND draft_status = 'pending'
      `;
      if ((pending[0]?.n ?? 0) === 0) return false;
      yield* sql`
        UPDATE reply_later SET draft_status = ${result.status}, draft_text = ${result.text},
          draft_error = ${result.error}, draft_for = ${result.draftFor},
          draft_updated_at = ${result.at}
        WHERE id = ${id}
      `;
      return true;
    }).pipe(orDie);

  const clearDraft = (id: ReplyLaterId) =>
    Effect.gen(function* () {
      const found = yield* sql<{ readonly n: number }>`
        SELECT count(*) AS n FROM reply_later WHERE id = ${id}
      `;
      if ((found[0]?.n ?? 0) === 0) return false;
      yield* sql`
        UPDATE reply_later SET draft_status = NULL, draft_text = NULL, draft_error = NULL,
          draft_provider = NULL, draft_for = NULL, draft_updated_at = NULL
        WHERE id = ${id}
      `;
      return true;
    }).pipe(orDie);

  const clearPendingDrafts = (except: ReplyLaterId | null) =>
    sql<{ readonly id: ReplyLaterId }>`
      UPDATE reply_later SET draft_status = NULL, draft_text = NULL, draft_error = NULL,
        draft_provider = NULL, draft_for = NULL, draft_updated_at = NULL
      WHERE draft_status = 'pending' AND id IS NOT ${except}
      RETURNING id
    `.pipe(
      Effect.map((cleared) => cleared.length),
      orDie,
    );

  return {
    rows,
    getRow,
    members,
    findEntry,
    insertEntry,
    addHeaders,
    deleteEntries,
    removeForReply,
    extendHeaders,
    removeRepliedInSent,
    setDraftPending,
    setAutoDraftPending,
    clearAutoDrafts,
    deleteAutoDraftEntries,
    pendingDrafts,
    setDraftResult,
    clearDraft,
    clearPendingDrafts,
  };
});

export class ReplyLaterStore extends Context.Service<
  ReplyLaterStore,
  Effect.Success<typeof make>
>()("kinglet/mail/ReplyLaterStore") {
  static readonly layer = Layer.effect(ReplyLaterStore, make);
}
