import {
  Account,
  Address,
  AttachmentInfo,
  ImapAccountConfig,
  SyncStatus,
  type AccountId,
  type IsoDateTime,
  type MailboxId,
  type Mailbox,
  type MailboxRole,
  type MessageDetail,
  type MessageFlags,
  type MessageId,
  type MessageListScope,
  type MessageSummary,
  type MessageTriage,
  type FollowUp,
  type FollowUpId,
} from "@nai/contracts";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import * as NodeCrypto from "node:crypto";
import type { RemoteFlags, RemoteFolder, RemoteHeader } from "./MailProvider.ts";

const decodeJson =
  <A>(schema: Schema.Codec<A, unknown>) =>
  (text: string): A =>
    Schema.decodeUnknownSync(schema)(JSON.parse(text));

const decodeAddresses = decodeJson(Schema.Array(Address));
const decodeConfig = decodeJson(ImapAccountConfig);
const decodeSyncStatus = decodeJson(SyncStatus);
const decodeAttachments = decodeJson(Schema.Array(AttachmentInfo));
const decodeStrings = decodeJson(Schema.Array(Schema.String));

const iso = (date: Date) => date.toISOString() as IsoDateTime;

interface AccountRow {
  readonly id: string;
  readonly provider: string;
  readonly preset: string;
  readonly email: string;
  readonly display_name: string;
  readonly config_json: string;
  readonly sync_status_json: string;
  readonly created_at: string;
}

interface MailboxRow {
  readonly id: string;
  readonly account_id: string;
  readonly path: string;
  readonly name: string;
  readonly role: string;
  readonly delimiter: string;
  readonly uid_validity: string | null;
  readonly uid_next: number | null;
  readonly unread: number;
  readonly total: number;
  readonly synced: number;
  readonly last_synced_at: string | null;
}

interface MessageRow {
  readonly id: string;
  readonly account_id: string;
  readonly mailbox_id: string;
  readonly uid: number;
  readonly message_id: string | null;
  readonly in_reply_to: string | null;
  readonly subject: string;
  readonly from_json: string;
  readonly to_json: string;
  readonly cc_json: string;
  readonly reply_to_json: string;
  readonly date: string;
  readonly seen: number;
  readonly flagged: number;
  readonly answered: number;
  readonly draft: number;
  readonly size: number;
  readonly has_attachments: number;
  readonly snippet: string;
}

interface BodyRow {
  readonly text: string | null;
  readonly html: string | null;
  readonly references_json: string;
  readonly attachments_json: string;
}

export interface StoredMailbox extends Mailbox {
  readonly delimiter: string;
  readonly uidValidity: string | null;
  readonly uidNext: number | null;
  readonly synced: boolean;
}

export interface StoredMessage {
  readonly summary: MessageSummary;
  readonly uid: number;
  readonly messageIdHeader: string | null;
  readonly inReplyTo: string | null;
  readonly replyTo: ReadonlyArray<Address>;
}

export interface MessageSearch {
  readonly query?: string | undefined;
  readonly accountId?: AccountId | undefined;
  readonly mailboxId?: MailboxId | undefined;
  readonly unreadOnly?: boolean | undefined;
  readonly limit: number;
}

export interface StoredBody {
  readonly text: string | null;
  readonly html: string | null;
  readonly references: ReadonlyArray<string>;
  readonly attachments: ReadonlyArray<AttachmentInfo>;
}

export interface NewFollowUp {
  readonly id: FollowUpId;
  readonly accountId: AccountId;
  readonly messageIdHeader: string;
  readonly subject: string;
  readonly to: ReadonlyArray<Address>;
  readonly sentAt: IsoDateTime;
  readonly remindAt: IsoDateTime;
}

export interface NewAccount {
  readonly preset: Account["preset"];
  readonly email: string;
  readonly displayName: string;
  readonly config: ImapAccountConfig;
}

const toAccount = (row: AccountRow): Account => ({
  id: row.id as AccountId,
  provider: "imap",
  preset: row.preset as Account["preset"],
  email: row.email,
  displayName: row.display_name,
  config: decodeConfig(row.config_json),
  syncStatus: decodeSyncStatus(row.sync_status_json),
  createdAt: row.created_at as IsoDateTime,
});

const toMailbox = (row: MailboxRow): StoredMailbox => ({
  id: row.id as MailboxId,
  accountId: row.account_id as AccountId,
  path: row.path,
  name: row.name,
  role: row.role as MailboxRole,
  unread: row.unread,
  total: row.total,
  delimiter: row.delimiter,
  uidValidity: row.uid_validity,
  uidNext: row.uid_next,
  synced: row.synced === 1,
});

const toMessage = (row: MessageRow): StoredMessage => ({
  uid: row.uid,
  messageIdHeader: row.message_id,
  inReplyTo: row.in_reply_to,
  replyTo: decodeAddresses(row.reply_to_json),
  summary: {
    id: row.id as MessageId,
    accountId: row.account_id as AccountId,
    mailboxId: row.mailbox_id as MailboxId,
    subject: row.subject,
    from: decodeAddresses(row.from_json),
    to: decodeAddresses(row.to_json),
    cc: decodeAddresses(row.cc_json),
    date: row.date as IsoDateTime,
    flags: {
      seen: row.seen === 1,
      flagged: row.flagged === 1,
      answered: row.answered === 1,
      draft: row.draft === 1,
    },
    hasAttachments: row.has_attachments === 1,
    snippet: row.snippet,
    size: row.size,
  },
});

const roleOrder: Record<MailboxRole, number> = {
  inbox: 0,
  flagged: 1,
  drafts: 2,
  sent: 3,
  archive: 4,
  all: 5,
  junk: 6,
  trash: 7,
  other: 8,
};

export const sortMailboxes = <M extends Pick<Mailbox, "role" | "name">>(
  mailboxes: ReadonlyArray<M>,
) =>
  mailboxes.toSorted(
    (a, b) => roleOrder[a.role] - roleOrder[b.role] || a.name.localeCompare(b.name),
  );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orDie = Effect.orDie;

  const listAccounts = sql<AccountRow>`SELECT * FROM accounts ORDER BY created_at`.pipe(
    Effect.map((rows) => rows.map(toAccount)),
    orDie,
  );

  const getAccount = (id: AccountId) =>
    sql<AccountRow>`SELECT * FROM accounts WHERE id = ${id}`.pipe(
      Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), toAccount)),
      orDie,
    );

  const findAccount = (email: string, imapHost: string) =>
    listAccounts.pipe(
      Effect.map((accounts) =>
        Option.fromNullishOr(
          accounts.find(
            (account) =>
              account.email.toLowerCase() === email.toLowerCase() &&
              account.config.imap.host.toLowerCase() === imapHost.toLowerCase(),
          ),
        ),
      ),
    );

  const insertAccount = (input: NewAccount) =>
    Effect.gen(function* () {
      const account: Account = {
        id: NodeCrypto.randomUUID() as AccountId,
        provider: "imap",
        preset: input.preset,
        email: input.email,
        displayName: input.displayName,
        config: input.config,
        syncStatus: { _tag: "idle", lastSyncedAt: null },
        createdAt: iso(new Date()),
      };
      yield* sql`INSERT INTO accounts ${sql.insert({
        id: account.id,
        provider: account.provider,
        preset: account.preset,
        email: account.email,
        display_name: account.displayName,
        config_json: JSON.stringify(account.config),
        sync_status_json: JSON.stringify(account.syncStatus),
        created_at: account.createdAt,
      })}`;
      return account;
    }).pipe(orDie);

  const deleteAccount = (id: AccountId) =>
    sql`DELETE FROM accounts WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const setSyncStatus = (id: AccountId, status: SyncStatus) =>
    sql`UPDATE accounts SET sync_status_json = ${JSON.stringify(status)} WHERE id = ${id}`.pipe(
      Effect.asVoid,
      orDie,
    );

  const listMailboxes = (accountId?: AccountId) =>
    (accountId === undefined
      ? sql<MailboxRow>`SELECT * FROM mailboxes`
      : sql<MailboxRow>`SELECT * FROM mailboxes WHERE account_id = ${accountId}`
    ).pipe(
      Effect.map((rows) => rows.map(toMailbox)),
      orDie,
    );

  const getMailbox = (id: MailboxId) =>
    sql<MailboxRow>`SELECT * FROM mailboxes WHERE id = ${id}`.pipe(
      Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), toMailbox)),
      orDie,
    );

  const replaceFolders = (accountId: AccountId, folders: ReadonlyArray<RemoteFolder>) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const existing = yield* listMailboxes(accountId);
          const byPath = new Map(existing.map((mailbox) => [mailbox.path, mailbox]));
          const keep = new Set(folders.map((folder) => folder.path));
          for (const mailbox of existing) {
            if (!keep.has(mailbox.path)) yield* sql`DELETE FROM mailboxes WHERE id = ${mailbox.id}`;
          }
          for (const folder of folders) {
            const current = byPath.get(folder.path);
            if (current === undefined) {
              yield* sql`INSERT INTO mailboxes ${sql.insert({
                id: NodeCrypto.randomUUID(),
                account_id: accountId,
                path: folder.path,
                name: folder.name,
                role: folder.role,
                delimiter: folder.delimiter,
                synced: folder.role === "inbox" ? 1 : 0,
              })}`;
            } else if (current.name !== folder.name || current.role !== folder.role) {
              yield* sql`UPDATE mailboxes SET name = ${folder.name}, role = ${folder.role} WHERE id = ${current.id}`;
            }
          }
          return yield* listMailboxes(accountId);
        }),
      )
      .pipe(orDie);

  const updateMailboxState = (
    id: MailboxId,
    state: {
      readonly uidValidity: string;
      readonly uidNext: number;
      readonly total: number;
      readonly unread: number;
    },
  ) =>
    sql`UPDATE mailboxes SET uid_validity = ${state.uidValidity}, uid_next = ${state.uidNext},
        total = ${state.total}, unread = ${state.unread}, last_synced_at = ${iso(new Date())}
        WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const markSynced = (id: MailboxId) =>
    sql`UPDATE mailboxes SET synced = 1 WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const clearMessages = (mailboxId: MailboxId) =>
    sql`DELETE FROM messages WHERE mailbox_id = ${mailboxId}`.pipe(Effect.asVoid, orDie);

  const uidBounds = (mailboxId: MailboxId) =>
    sql<{ readonly min_uid: number | null; readonly max_uid: number | null; readonly n: number }>`
      SELECT min(uid) AS min_uid, max(uid) AS max_uid, count(*) AS n FROM messages WHERE mailbox_id = ${mailboxId}
    `.pipe(
      Effect.map((rows) => ({
        min: rows[0]?.min_uid ?? null,
        max: rows[0]?.max_uid ?? null,
        count: rows[0]?.n ?? 0,
      })),
      orDie,
    );

  const upsertHeaders = (
    accountId: AccountId,
    mailboxId: MailboxId,
    headers: ReadonlyArray<RemoteHeader>,
  ) =>
    sql
      .withTransaction(
        Effect.forEach(
          headers,
          (header) =>
            sql`INSERT INTO messages ${sql.insert({
              id: NodeCrypto.randomUUID(),
              account_id: accountId,
              mailbox_id: mailboxId,
              uid: header.uid,
              message_id: header.messageId,
              in_reply_to: header.inReplyTo,
              subject: header.subject,
              from_json: JSON.stringify(header.from),
              to_json: JSON.stringify(header.to),
              cc_json: JSON.stringify(header.cc),
              reply_to_json: JSON.stringify(header.replyTo),
              date: header.date.toISOString(),
              seen: header.flags.seen ? 1 : 0,
              flagged: header.flags.flagged ? 1 : 0,
              answered: header.flags.answered ? 1 : 0,
              draft: header.flags.draft ? 1 : 0,
              size: header.size,
              has_attachments: header.hasAttachments ? 1 : 0,
            })}
            ON CONFLICT (mailbox_id, uid) DO UPDATE SET
              seen = excluded.seen, flagged = excluded.flagged,
              answered = excluded.answered, draft = excluded.draft`,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const reconcileFlags = (
    mailboxId: MailboxId,
    fromUid: number,
    remote: ReadonlyArray<RemoteFlags>,
  ) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const local = yield* sql<{
            readonly uid: number;
            readonly seen: number;
            readonly flagged: number;
            readonly answered: number;
            readonly draft: number;
          }>`
            SELECT uid, seen, flagged, answered, draft FROM messages WHERE mailbox_id = ${mailboxId} AND uid >= ${fromUid}
          `;
          const remoteByUid = new Map(remote.map((entry) => [entry.uid, entry.flags]));
          let changed = 0;
          for (const row of local) {
            const flags = remoteByUid.get(row.uid);
            if (flags === undefined) {
              yield* sql`DELETE FROM messages WHERE mailbox_id = ${mailboxId} AND uid = ${row.uid}`;
              changed++;
            } else if (
              (row.seen === 1) !== flags.seen ||
              (row.flagged === 1) !== flags.flagged ||
              (row.answered === 1) !== flags.answered ||
              (row.draft === 1) !== flags.draft
            ) {
              yield* sql`UPDATE messages SET seen = ${flags.seen ? 1 : 0}, flagged = ${flags.flagged ? 1 : 0},
                answered = ${flags.answered ? 1 : 0}, draft = ${flags.draft ? 1 : 0}
                WHERE mailbox_id = ${mailboxId} AND uid = ${row.uid}`;
              changed++;
            }
          }
          return changed;
        }),
      )
      .pipe(orDie);

  const setLocalFlags = (
    messageId: MessageId,
    flags: { readonly [K in keyof MessageFlags]?: boolean | undefined },
  ) =>
    Effect.gen(function* () {
      const updates: Record<string, number> = {};
      for (const [key, value] of Object.entries(flags)) {
        if (value !== undefined) updates[key] = value ? 1 : 0;
      }
      if (Object.keys(updates).length === 0) return;
      yield* sql`UPDATE messages SET ${sql.update(updates)} WHERE id = ${messageId}`;
    }).pipe(orDie);

  const scopeFilter = (scope: MessageListScope) => {
    switch (scope._tag) {
      case "mailbox":
        return sql`m.mailbox_id = ${scope.mailboxId}`;
      case "allInboxes":
        return sql`m.mailbox_id IN (SELECT id FROM mailboxes WHERE role = 'inbox')`;
      case "snoozed":
        return sql`m.id IN (SELECT message_id FROM message_snoozes)`;
    }
  };

  const visibleFilter = (scope: MessageListScope) =>
    scope._tag === "snoozed"
      ? scopeFilter(scope)
      : sql`${scopeFilter(scope)} AND m.id NOT IN (SELECT message_id FROM message_snoozes)`;

  const listMessages = (scope: MessageListScope, limit: number) =>
    sql<MessageRow>`
      SELECT m.* FROM messages m WHERE ${visibleFilter(scope)} ORDER BY m.date DESC, m.uid DESC LIMIT ${limit}
    `.pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );

  const searchMessages = (filter: MessageSearch) => {
    const conditions = [sql`1 = 1`];
    if (filter.accountId !== undefined) conditions.push(sql`m.account_id = ${filter.accountId}`);
    if (filter.mailboxId !== undefined) conditions.push(sql`m.mailbox_id = ${filter.mailboxId}`);
    if (filter.unreadOnly) conditions.push(sql`m.seen = 0`);
    const terms = (filter.query ?? "")
      .trim()
      .split(/\s+/)
      .filter((term) => term.length > 0);
    for (const term of terms) {
      const pattern = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conditions.push(
        sql`(m.subject LIKE ${pattern} ESCAPE '\\' OR m.from_json LIKE ${pattern} ESCAPE '\\'
          OR m.to_json LIKE ${pattern} ESCAPE '\\' OR m.snippet LIKE ${pattern} ESCAPE '\\'
          OR b.text LIKE ${pattern} ESCAPE '\\')`,
      );
    }
    return sql<MessageRow>`
      SELECT m.* FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id
      WHERE ${sql.and(conditions)} ORDER BY m.date DESC, m.uid DESC LIMIT ${filter.limit}
    `.pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );
  };

  const countMessages = (scope: MessageListScope) =>
    sql<{
      readonly n: number;
    }>`SELECT count(*) AS n FROM messages m WHERE ${scopeFilter(scope)}`.pipe(
      Effect.map((rows) => rows[0]?.n ?? 0),
      orDie,
    );

  const getMessage = (id: MessageId) =>
    sql<MessageRow>`SELECT * FROM messages WHERE id = ${id}`.pipe(
      Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), toMessage)),
      orDie,
    );

  const getBody = (id: MessageId) =>
    sql<BodyRow>`SELECT text, html, references_json, attachments_json FROM message_bodies WHERE message_id = ${id}`.pipe(
      Effect.map((rows) =>
        Option.map(Option.fromNullishOr(rows[0]), (row): StoredBody => ({
          text: row.text,
          html: row.html,
          references: decodeStrings(row.references_json),
          attachments: decodeAttachments(row.attachments_json),
        })),
      ),
      orDie,
    );

  const saveBody = (id: MessageId, body: StoredBody, snippet: string) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const exists = yield* sql<{
            readonly n: number;
          }>`SELECT count(*) AS n FROM messages WHERE id = ${id}`;
          if ((exists[0]?.n ?? 0) === 0) return;
          yield* sql`INSERT OR REPLACE INTO message_bodies ${sql.insert({
            message_id: id,
            text: body.text,
            html: body.html,
            references_json: JSON.stringify(body.references),
            attachments_json: JSON.stringify(body.attachments),
            fetched_at: new Date().toISOString(),
          })}`;
          yield* sql`UPDATE messages SET snippet = ${snippet} WHERE id = ${id}`;
        }),
      )
      .pipe(orDie);

  const messagesWithoutBody = (mailboxId: MailboxId, limit: number) =>
    sql<MessageRow>`
      SELECT m.* FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id
      WHERE m.mailbox_id = ${mailboxId} AND b.message_id IS NULL
      ORDER BY m.date DESC LIMIT ${limit}
    `.pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );

  const getMessages = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed([] as ReadonlyArray<StoredMessage>)
      : sql<MessageRow>`SELECT * FROM messages WHERE ${sql.in("id", ids)}`.pipe(
          Effect.map((rows) => rows.map(toMessage)),
          orDie,
        );

  const deleteMessages = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.void
      : sql`DELETE FROM messages WHERE ${sql.in("id", ids)}`.pipe(Effect.asVoid, orDie);

  const inboxFilter = sql`m.mailbox_id IN (SELECT id FROM mailboxes WHERE role = 'inbox')`;

  const untriagedInbox = (limit: number) =>
    sql<MessageRow>`
      SELECT m.* FROM messages m LEFT JOIN message_triage t ON t.message_id = m.id
      WHERE ${inboxFilter} AND t.message_id IS NULL
      ORDER BY m.date DESC, m.uid DESC LIMIT ${limit}
    `.pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );

  const countUntriagedInbox = sql<{ readonly n: number }>`
    SELECT count(*) AS n FROM messages m LEFT JOIN message_triage t ON t.message_id = m.id
    WHERE ${inboxFilter} AND t.message_id IS NULL
  `.pipe(
    Effect.map((rows) => rows[0]?.n ?? 0),
    orDie,
  );

  const saveTriage = (entries: ReadonlyArray<MessageTriage>) =>
    sql
      .withTransaction(
        Effect.forEach(
          entries,
          (entry) => sql`
            INSERT INTO message_triage (message_id, category, reason, provider, triaged_at)
            SELECT ${entry.messageId}, ${entry.category}, ${entry.reason}, ${entry.provider}, ${entry.triagedAt}
            WHERE EXISTS (SELECT 1 FROM messages WHERE id = ${entry.messageId})
            ON CONFLICT (message_id) DO UPDATE SET
              category = excluded.category,
              reason = excluded.reason,
              provider = excluded.provider,
              triaged_at = excluded.triaged_at
          `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const listTriage = sql<{
    readonly message_id: string;
    readonly category: string;
    readonly reason: string;
    readonly provider: string;
    readonly triaged_at: string;
  }>`
    SELECT t.* FROM message_triage t JOIN messages m ON m.id = t.message_id WHERE ${inboxFilter}
  `.pipe(
    Effect.map((rows) =>
      rows.map((row): MessageTriage => ({
        messageId: row.message_id as MessageTriage["messageId"],
        category: row.category as MessageTriage["category"],
        reason: row.reason,
        provider: row.provider as MessageTriage["provider"],
        triagedAt: row.triaged_at as IsoDateTime,
      })),
    ),
    orDie,
  );

  const snooze = (ids: ReadonlyArray<MessageId>, until: IsoDateTime, now: IsoDateTime) =>
    sql
      .withTransaction(
        Effect.forEach(
          ids,
          (id) => sql`
            INSERT INTO message_snoozes (message_id, until, created_at)
            SELECT ${id}, ${until}, ${now} WHERE EXISTS (SELECT 1 FROM messages WHERE id = ${id})
            ON CONFLICT (message_id) DO UPDATE SET until = excluded.until
          `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const unsnooze = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.void
      : sql`DELETE FROM message_snoozes WHERE ${sql.in("message_id", ids)}`.pipe(
          Effect.asVoid,
          orDie,
        );

  const listSnoozes = sql<{ readonly message_id: string; readonly until: string }>`
    SELECT message_id, until FROM message_snoozes ORDER BY until
  `.pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        messageId: row.message_id as MessageId,
        until: row.until as IsoDateTime,
      })),
    ),
    orDie,
  );

  const takeDueSnoozes = (now: IsoDateTime) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql<{ readonly message_id: string }>`
            SELECT message_id FROM message_snoozes WHERE until <= ${now}
          `;
          const ids = rows.map((row) => row.message_id as MessageId);
          if (ids.length > 0)
            yield* sql`DELETE FROM message_snoozes WHERE ${sql.in("message_id", ids)}`;
          return ids;
        }),
      )
      .pipe(orDie);

  const insertFollowUp = (entry: NewFollowUp) =>
    sql`INSERT INTO follow_ups ${sql.insert({
      id: entry.id,
      account_id: entry.accountId,
      message_id_header: entry.messageIdHeader,
      subject: entry.subject,
      recipients_json: JSON.stringify(entry.to),
      sent_at: entry.sentAt,
      remind_at: entry.remindAt,
      status: "waiting",
    })}`.pipe(Effect.asVoid, orDie);

  const listFollowUps = (now: IsoDateTime) =>
    sql<{
      readonly id: string;
      readonly account_id: string;
      readonly subject: string;
      readonly recipients_json: string;
      readonly sent_at: string;
      readonly remind_at: string;
    }>`
      SELECT id, account_id, subject, recipients_json, sent_at, remind_at FROM follow_ups
      WHERE status = 'waiting' ORDER BY remind_at
    `.pipe(
      Effect.map((rows) =>
        rows.map((row): FollowUp => ({
          id: row.id as FollowUpId,
          accountId: row.account_id as AccountId,
          subject: row.subject,
          to: decodeAddresses(row.recipients_json),
          sentAt: row.sent_at as IsoDateTime,
          remindAt: row.remind_at as IsoDateTime,
          due: row.remind_at <= now,
        })),
      ),
      orDie,
    );

  const dismissFollowUp = (id: FollowUpId) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ readonly n: number }>`
        SELECT count(*) AS n FROM follow_ups WHERE id = ${id} AND status = 'waiting'
      `;
      if ((rows[0]?.n ?? 0) === 0) return false;
      yield* sql`UPDATE follow_ups SET status = 'dismissed' WHERE id = ${id}`;
      return true;
    }).pipe(orDie);

  const markRepliedFollowUps = (now: IsoDateTime) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql<{ readonly id: string }>`
            SELECT f.id FROM follow_ups f WHERE f.status = 'waiting' AND EXISTS (
              SELECT 1 FROM messages m
              JOIN mailboxes b ON b.id = m.mailbox_id
              LEFT JOIN message_bodies mb ON mb.message_id = m.id
              WHERE m.account_id = f.account_id
                AND b.role NOT IN ('sent', 'drafts')
                AND (m.in_reply_to = f.message_id_header
                  OR instr(coalesce(mb.references_json, ''), f.message_id_header) > 0)
            )
          `;
          const ids = rows.map((row) => row.id);
          if (ids.length > 0) {
            yield* sql`UPDATE follow_ups SET status = 'replied', replied_at = ${now} WHERE ${sql.in("id", ids)}`;
          }
          return ids.length;
        }),
      )
      .pipe(orDie);

  const countFollowUpsDueBetween = (after: IsoDateTime, upTo: IsoDateTime) =>
    sql<{ readonly n: number }>`
      SELECT count(*) AS n FROM follow_ups
      WHERE status = 'waiting' AND remind_at > ${after} AND remind_at <= ${upTo}
    `.pipe(
      Effect.map((rows) => rows[0]?.n ?? 0),
      orDie,
    );

  const findMailboxByRole = (accountId: AccountId, role: MailboxRole) =>
    listMailboxes(accountId).pipe(
      Effect.map((mailboxes) =>
        Option.fromNullishOr(mailboxes.find((mailbox) => mailbox.role === role)),
      ),
    );

  const adjustCounts = (
    mailboxId: MailboxId,
    delta: { readonly total: number; readonly unread: number },
  ) =>
    sql`UPDATE mailboxes SET total = max(total + ${delta.total}, 0), unread = max(unread + ${delta.unread}, 0) WHERE id = ${mailboxId}`.pipe(
      Effect.asVoid,
      orDie,
    );

  const toDetail = (message: StoredMessage, body: StoredBody): MessageDetail => ({
    summary: message.summary,
    messageIdHeader: message.messageIdHeader,
    inReplyTo: message.inReplyTo,
    references: body.references,
    replyTo: message.replyTo,
    text: body.text,
    html: body.html,
    attachments: body.attachments,
  });

  return {
    listAccounts,
    getAccount,
    findAccount,
    insertAccount,
    deleteAccount,
    setSyncStatus,
    listMailboxes,
    getMailbox,
    replaceFolders,
    updateMailboxState,
    markSynced,
    clearMessages,
    uidBounds,
    upsertHeaders,
    reconcileFlags,
    setLocalFlags,
    listMessages,
    searchMessages,
    countMessages,
    getMessage,
    getMessages,
    deleteMessages,
    findMailboxByRole,
    insertFollowUp,
    listFollowUps,
    dismissFollowUp,
    markRepliedFollowUps,
    countFollowUpsDueBetween,
    snooze,
    unsnooze,
    listSnoozes,
    takeDueSnoozes,
    untriagedInbox,
    countUntriagedInbox,
    saveTriage,
    listTriage,
    adjustCounts,
    getBody,
    saveBody,
    messagesWithoutBody,
    toDetail,
  };
});

export class MailStore extends Context.Service<MailStore, Effect.Success<typeof make>>()(
  "nai/mail/MailStore",
) {
  static readonly layer = Layer.effect(MailStore, make);
}
