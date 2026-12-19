import {
  Account,
  AccountAuth,
  AccountSyncError,
  Address,
  AttachmentInfo,
  ImapAccountConfig,
  SyncStatus,
  type AccountHealth,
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
  type SearchScope,
  type MessageTriage,
  type FollowUp,
  type FollowUpId,
  type ConversationId,
  type MutedConversation,
  type WatchedConversation,
  type SenderBundle,
  type SenderDestination,
  normalizeSender,
  searchWords,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, type Statement } from "effect/sql";
import { decodeTarget, targetLabel, type UnsubscribeTarget } from "./unsubscribe.ts";
import * as NodeCrypto from "node:crypto";
import type { RemoteFlags, RemoteFolder, RemoteHeader } from "./MailProvider.ts";

const decodeJson =
  <A>(schema: Schema.Codec<A, unknown>) =>
  (text: string): A =>
    Schema.decodeUnknownSync(schema)(JSON.parse(text));

const decodeAddresses = decodeJson(Schema.Array(Address));
const decodeConfig = decodeJson(ImapAccountConfig);
const decodeSyncStatus = decodeJson(SyncStatus);
const decodeAuth = decodeJson(AccountAuth);
const decodeSyncError = decodeJson(AccountSyncError);
const decodeAttachments = decodeJson(Schema.Array(AttachmentInfo));
const decodeStrings = decodeJson(Schema.Array(Schema.String));

const iso = (date: Date) => date.toISOString() as IsoDateTime;

export const HANDLED_KEPT_DAYS = 30;

interface AccountRow {
  readonly id: string;
  readonly provider: string;
  readonly preset: string;
  readonly email: string;
  readonly display_name: string;
  readonly signature: string;
  readonly color: string | null;
  readonly config_json: string;
  readonly sync_status_json: string;
  readonly auth_json: string;
  readonly created_at: string;
}

interface AccountHealthRow {
  readonly id: string;
  readonly email: string;
  readonly last_pass_at: string | null;
  readonly last_synced_at: string | null;
  readonly last_error: string | null;
}

export type SyncPass =
  | { readonly _tag: "ok"; readonly at: IsoDateTime }
  | ({ readonly _tag: "error" } & AccountSyncError);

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
  readonly automation_uid: number | null;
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
  readonly found: number;
}

interface BodyRow {
  readonly text: string | null;
  readonly html: string | null;
  readonly references_json: string;
  readonly attachments_json: string;
  readonly unsubscribe_json: string | null;
}

export interface StoredMailbox extends Mailbox {
  readonly delimiter: string;
  readonly uidValidity: string | null;
  readonly uidNext: number | null;
  readonly synced: boolean;
  readonly automationUid: number | null;
}

export interface StoredTriage extends MessageTriage {
  readonly ruleId: string | null;
}

export interface RulePick {
  readonly messageId: MessageId;
  readonly ruleId: string;
}

export interface ArrivalRecord {
  readonly uidValidity: string;
  readonly uidNext: number;
  readonly waits: boolean;
  readonly deadlineMillis: number;
  readonly catchUp: boolean;
}

export interface StoredMessage {
  readonly summary: MessageSummary;
  readonly uid: number;
  readonly messageIdHeader: string | null;
  readonly inReplyTo: string | null;
  readonly replyTo: ReadonlyArray<Address>;
  readonly found: boolean;
}

export interface SearchPosition {
  readonly date: IsoDateTime;
  readonly uid: number;
  readonly id: MessageId;
}

export type ListScope = Exclude<MessageListScope, SearchScope>;

export interface MessageSearch {
  readonly query?: string | undefined;
  readonly accountId?: AccountId | undefined;
  readonly mailboxId?: MailboxId | undefined;
  readonly unreadOnly?: boolean | undefined;
  readonly since?: IsoDateTime | undefined;
  readonly until?: IsoDateTime | undefined;
  readonly after?: SearchPosition | undefined;
  readonly attachmentsOnly?: boolean | undefined;
  readonly skipTrashAndJunk?: boolean | undefined;
  readonly alsoIds?: ReadonlyArray<MessageId> | undefined;
  readonly onlyIds?: ReadonlyArray<MessageId> | undefined;
  readonly oncePerMessage?: boolean | undefined;
  readonly limit: number;
}

export interface ListOptions {
  readonly hideScreened?: boolean;
  readonly showPending?: boolean;
}

export interface StoredBody {
  readonly text: string | null;
  readonly html: string | null;
  readonly references: ReadonlyArray<string>;
  readonly attachments: ReadonlyArray<AttachmentInfo>;
  readonly unsubscribe: UnsubscribeTarget | null;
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

export interface WaitingFollowUp extends FollowUp {
  readonly messageId: MessageId | null;
}

export interface NewAccount {
  readonly preset: Account["preset"];
  readonly email: string;
  readonly displayName: string;
  readonly config: ImapAccountConfig;
  readonly auth?: AccountAuth;
}

const toAccount = (row: AccountRow): Account => ({
  id: row.id as AccountId,
  provider: "imap",
  preset: row.preset as Account["preset"],
  email: row.email,
  displayName: row.display_name,
  signature: row.signature,
  color: row.color as Account["color"],
  config: decodeConfig(row.config_json),
  auth: decodeAuth(row.auth_json),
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
  automationUid: row.automation_uid,
});

const toMessage = (row: MessageRow): StoredMessage => ({
  uid: row.uid,
  messageIdHeader: row.message_id,
  inReplyTo: row.in_reply_to,
  replyTo: decodeAddresses(row.reply_to_json),
  found: row.found === 1,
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

const hasNonAscii = (text: string) => [...text].some((char) => (char.codePointAt(0) ?? 0) > 127);

export const likeVariants = (term: string) => {
  if (!hasNonAscii(term)) return [term];
  const lower = term.toLowerCase();
  return [
    ...new Set([term, lower, term.toUpperCase(), lower.charAt(0).toUpperCase() + lower.slice(1)]),
  ];
};

const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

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
        signature: "",
        color: null,
        config: input.config,
        auth: input.auth ?? { _tag: "password" },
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
        auth_json: JSON.stringify(account.auth),
        created_at: account.createdAt,
      })}`;
      return account;
    }).pipe(orDie);

  const setSignature = (id: AccountId, signature: string) =>
    sql`UPDATE accounts SET signature = ${signature} WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const setColor = (id: AccountId, color: Account["color"]) =>
    sql`UPDATE accounts SET color = ${color} WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const deleteAccount = (id: AccountId) =>
    sql`DELETE FROM accounts WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const setSyncStatus = (id: AccountId, status: SyncStatus) =>
    sql`UPDATE accounts SET sync_status_json = ${JSON.stringify(status)} WHERE id = ${id}`.pipe(
      Effect.asVoid,
      orDie,
    );

  const recordPass = (id: AccountId, pass: SyncPass) =>
    (pass._tag === "ok"
      ? sql`UPDATE accounts SET last_pass_at = ${pass.at}, last_synced_at = ${pass.at},
          last_error = NULL WHERE id = ${id}`
      : sql`UPDATE accounts SET last_pass_at = ${pass.at}, last_error = ${JSON.stringify({
          message: pass.message,
          at: pass.at,
          reason: pass.reason,
        })} WHERE id = ${id}`
    ).pipe(Effect.asVoid, orDie);

  const listAccountHealth = sql<AccountHealthRow>`
    SELECT id, email, last_pass_at, last_synced_at, last_error FROM accounts ORDER BY created_at
  `.pipe(
    Effect.map((rows) =>
      rows.map((row): AccountHealth => ({
        accountId: row.id as AccountId,
        email: row.email,
        lastPassAt: row.last_pass_at as IsoDateTime | null,
        lastSyncedAt: row.last_synced_at as IsoDateTime | null,
        lastError: row.last_error === null ? null : decodeSyncError(row.last_error),
      })),
    ),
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
          if (existing.length > 0 && !folders.some((folder) => folder.role === "inbox")) {
            return existing;
          }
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
        total = ${state.total}, unread = ${state.unread}, last_synced_at = ${iso(new Date())},
        automation_uid = coalesce(automation_uid, (SELECT max(uid) FROM messages WHERE mailbox_id = ${id}), 0)
        WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const setAutomationUid = (
    id: MailboxId,
    uid: number,
    expected: { readonly uid: number; readonly uidValidity: string | null },
  ) =>
    sql<{ readonly id: string }>`UPDATE mailboxes SET automation_uid = ${uid}
        WHERE id = ${id} AND automation_uid = ${expected.uid} AND uid_validity IS ${expected.uidValidity}
        RETURNING id`.pipe(
      Effect.map((rows) => rows.length > 0),
      orDie,
    );

  const clearAutomationUids =
    sql`UPDATE mailboxes SET automation_uid = NULL WHERE role = 'inbox'`.pipe(Effect.asVoid, orDie);

  const handledInboxIdsAbove = (mailboxId: MailboxId, uid: number) =>
    sql<{ readonly id: string }>`
      SELECT m.id FROM messages m
      JOIN automation_handled h ON h.account_id = m.account_id AND h.message_id_header = m.message_id
      WHERE m.mailbox_id = ${mailboxId} AND m.uid > ${uid}
    `.pipe(
      Effect.map((rows): ReadonlySet<MessageId> => new Set(rows.map((row) => row.id as MessageId))),
      orDie,
    );

  const markHandled = (accountId: AccountId, headers: ReadonlyArray<string>) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const now = new Date();
          for (const header of headers) {
            yield* sql`
              INSERT INTO automation_handled (account_id, message_id_header, handled_at)
              VALUES (${accountId}, ${header}, ${iso(now)})
              ON CONFLICT (account_id, message_id_header) DO UPDATE SET handled_at = excluded.handled_at
            `;
          }
          const cutoff = new Date(now.getTime() - HANDLED_KEPT_DAYS * 24 * 60 * 60 * 1000);
          yield* sql`DELETE FROM automation_handled WHERE handled_at < ${iso(cutoff)}`;
        }),
      )
      .pipe(orDie);

  const markSynced = (id: MailboxId) =>
    sql`UPDATE mailboxes SET synced = 1 WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const senderHasMailIn = (address: string, mailboxIds: ReadonlyArray<MailboxId>, since: string) =>
    mailboxIds.length === 0
      ? Effect.succeed(false)
      : sql<{ readonly n: number }>`
          SELECT count(*) AS n FROM messages
          WHERE sender = ${address} AND date >= ${since} AND ${sql.in("mailbox_id", mailboxIds)}
        `.pipe(
          Effect.map((rows) => (rows[0]?.n ?? 0) > 0),
          orDie,
        );

  const sendersIn = (mailboxIds: ReadonlyArray<MailboxId>, since: string) =>
    mailboxIds.length === 0
      ? Effect.succeed<ReadonlyArray<string>>([])
      : sql<{ readonly sender: string }>`
          SELECT DISTINCT sender FROM messages
          WHERE sender != '' AND date >= ${since} AND ${sql.in("mailbox_id", mailboxIds)}
        `.pipe(
          Effect.map((rows): ReadonlyArray<string> => rows.map((row) => row.sender)),
          orDie,
        );

  const sendersAmong = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed<ReadonlyArray<string>>([])
      : sql<{ readonly sender: string }>`
          SELECT DISTINCT sender FROM messages WHERE sender != '' AND ${sql.in("id", ids)}
        `.pipe(
          Effect.map((rows): ReadonlyArray<string> => rows.map((row) => row.sender)),
          orDie,
        );

  const clearMessages = (mailboxId: MailboxId) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM messages WHERE mailbox_id = ${mailboxId}`;
          yield* sql`UPDATE screener_marks SET uid = 0 WHERE mailbox_id = ${mailboxId}`;
          yield* sql`UPDATE mailboxes SET automation_uid = NULL WHERE id = ${mailboxId}`;
        }),
      )
      .pipe(orDie);

  const uidBounds = (mailboxId: MailboxId) =>
    sql<{ readonly min_uid: number | null; readonly max_uid: number | null; readonly n: number }>`
      SELECT min(uid) AS min_uid, max(uid) AS max_uid, count(*) AS n FROM messages
      WHERE mailbox_id = ${mailboxId} AND found = 0
    `.pipe(
      Effect.map((rows) => ({
        min: rows[0]?.min_uid ?? null,
        max: rows[0]?.max_uid ?? null,
        count: rows[0]?.n ?? 0,
      })),
      orDie,
    );

  const recordArrival = (
    accountId: AccountId,
    mailboxId: MailboxId,
    messageId: string,
    header: RemoteHeader,
    arrival: ArrivalRecord,
  ) => {
    const stored = new Date();
    const waiting = arrival.waits && !header.flags.seen;
    return sql`INSERT INTO mail_arrivals ${sql.insert({
      id: NodeCrypto.randomUUID(),
      account_id: accountId,
      mailbox_id: mailboxId,
      uid_validity: arrival.uidValidity,
      uid: header.uid,
      message_id: messageId,
      message_id_header: header.messageId,
      stored_at: iso(stored),
      deadline_at: iso(new Date(stored.getTime() + arrival.deadlineMillis)),
      processing: waiting ? "waiting" : "done",
      released_at: waiting ? null : iso(stored),
      release_reason: waiting ? null : "immediate",
      alert: "pending",
      catch_up: arrival.catchUp ? 1 : 0,
    })}
    ON CONFLICT (mailbox_id, uid_validity, uid) DO NOTHING`;
  };

  const upsertHeaders = (
    accountId: AccountId,
    mailboxId: MailboxId,
    headers: ReadonlyArray<RemoteHeader>,
    arrival?: ArrivalRecord,
  ) =>
    sql
      .withTransaction(
        Effect.forEach(
          headers,
          (header) =>
            Effect.gen(function* () {
              const rows = yield* sql<{ readonly id: string }>`INSERT INTO messages ${sql.insert({
                id: NodeCrypto.randomUUID(),
                account_id: accountId,
                mailbox_id: mailboxId,
                uid: header.uid,
                sender: normalizeSender(header.from[0]?.address ?? ""),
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
                answered = excluded.answered, draft = excluded.draft, found = 0
              RETURNING id`;
              const stored = rows[0];
              if (arrival === undefined || stored === undefined || header.uid < arrival.uidNext)
                return;
              yield* recordArrival(accountId, mailboxId, stored.id, header, arrival);
            }),
          { discard: true },
        ),
      )
      .pipe(orDie);

  const storeFound = (
    accountId: AccountId,
    mailboxId: MailboxId,
    headers: ReadonlyArray<RemoteHeader>,
  ) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          for (const header of headers) {
            yield* sql`INSERT INTO messages ${sql.insert({
              id: NodeCrypto.randomUUID(),
              account_id: accountId,
              mailbox_id: mailboxId,
              uid: header.uid,
              sender: normalizeSender(header.from[0]?.address ?? ""),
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
              found: 1,
            })}
            ON CONFLICT (mailbox_id, uid) DO UPDATE SET
              seen = excluded.seen, flagged = excluded.flagged,
              answered = excluded.answered, draft = excluded.draft`;
          }
        }),
      )
      .pipe(orDie);

  const messagesAt = (mailboxId: MailboxId, uids: ReadonlyArray<number>) =>
    uids.length === 0
      ? Effect.succeed([] as ReadonlyArray<StoredMessage>)
      : sql<MessageRow>`
          SELECT * FROM messages WHERE mailbox_id = ${mailboxId} AND ${sql.in("uid", uids)}
        `.pipe(
          Effect.map((rows) => rows.map(toMessage)),
          orDie,
        );

  const foundIn = (mailboxId: MailboxId) =>
    sql<MessageRow>`SELECT * FROM messages WHERE mailbox_id = ${mailboxId} AND found = 1`.pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );

  const setUidValidity = (id: MailboxId, uidValidity: string) =>
    sql`UPDATE mailboxes SET uid_validity = ${uidValidity} WHERE id = ${id}`.pipe(
      Effect.asVoid,
      orDie,
    );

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

  const inboxFilter = sql`m.found = 0 AND m.mailbox_id IN (SELECT id FROM mailboxes WHERE role = 'inbox')`;

  const destinationOf = sql`coalesce((SELECT d.destination FROM senders d WHERE d.address = m.sender), 'imbox')`;

  const replyLaterTargets = sql`
    SELECT r.id AS entry_id, r.rowid AS seq, r.added_at, (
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

  const scopeFilter = (scope: ListScope) => {
    switch (scope._tag) {
      case "mailbox":
        return sql`m.mailbox_id = ${scope.mailboxId} AND m.found = 0`;
      case "allInboxes":
        return sql`${inboxFilter} AND ${destinationOf} = 'imbox'`;
      case "destination":
        return sql`${inboxFilter} AND ${destinationOf} = ${scope.destination}`;
      case "sender":
        return sql`${inboxFilter} AND m.sender = ${normalizeSender(scope.address)}`;
      case "snoozed":
        return sql`m.id IN (SELECT message_id FROM message_snoozes)`;
      case "replyLater":
        return sql`m.id IN (SELECT target FROM (${replyLaterTargets}))`;
    }
  };

  const localFilter = (scope: ListScope) =>
    scope._tag === "mailbox" || scope._tag === "snoozed" || scope._tag === "replyLater"
      ? scopeFilter(scope)
      : inboxFilter;

  const screenedFilter = sql`(m.sender = '' OR m.mailbox_id NOT IN (SELECT id FROM mailboxes WHERE role = 'inbox')
    OR EXISTS (SELECT 1 FROM senders s WHERE s.address = m.sender AND s.decision = 'allowed'))`;

  const pendingFilter = sql`m.id NOT IN (SELECT message_id FROM mail_arrivals
    WHERE released_at IS NULL AND message_id IS NOT NULL)`;

  const holdsPending = (scope: ListScope) =>
    scope._tag !== "snoozed" && scope._tag !== "replyLater";

  const shownFilter = (scope: ListScope, options: ListOptions) => {
    const base =
      scope._tag === "snoozed"
        ? scopeFilter(scope)
        : sql`${scopeFilter(scope)} AND m.id NOT IN (SELECT message_id FROM message_snoozes)`;
    return options.hideScreened === true ? sql`${base} AND ${screenedFilter}` : base;
  };

  const visibleFilter = (scope: ListScope, options: ListOptions) =>
    holdsPending(scope) && options.showPending !== true
      ? sql`${shownFilter(scope, options)} AND ${pendingFilter}`
      : shownFilter(scope, options);

  const pendingIn = (scope: ListScope, options: ListOptions = {}) =>
    holdsPending(scope)
      ? sql<{ readonly id: string }>`
          SELECT a.id FROM mail_arrivals a JOIN messages m ON m.id = a.message_id
          WHERE a.released_at IS NULL AND ${shownFilter(scope, options)}
          ORDER BY a.stored_at, a.uid, a.id
        `.pipe(
          Effect.map((rows) => rows.map((row) => row.id)),
          orDie,
        )
      : Effect.succeed<ReadonlyArray<string>>([]);

  const listMessages = (scope: ListScope, limit: number, options: ListOptions = {}) =>
    (scope._tag === "replyLater"
      ? sql<MessageRow>`
          SELECT m.* FROM (${replyLaterTargets}) rl JOIN messages m ON m.id = rl.target
          WHERE ${visibleFilter(scope, options)} ORDER BY rl.added_at, rl.seq LIMIT ${limit}
        `
      : sql<MessageRow>`
          SELECT m.* FROM messages m WHERE ${visibleFilter(scope, options)} ORDER BY m.date DESC, m.uid DESC LIMIT ${limit}
        `
    ).pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );

  const unreadIds = (scope: ListScope, options: ListOptions = {}) =>
    sql<{ readonly id: string }>`
      SELECT m.id FROM messages m WHERE ${visibleFilter(scope, { ...options, showPending: false })} AND m.seen = 0
    `.pipe(
      Effect.map((rows) => rows.map((row) => row.id as MessageId)),
      orDie,
    );

  const visibleInbox = (options: ListOptions) => {
    const base = sql`${inboxFilter} AND m.id NOT IN (SELECT message_id FROM message_snoozes)`;
    const screened = options.hideScreened === true ? sql`${base} AND ${screenedFilter}` : base;
    return options.showPending === true ? screened : sql`${screened} AND ${pendingFilter}`;
  };

  const unreadByDestination = (options: ListOptions = {}) =>
    sql<{ readonly destination: string; readonly n: number }>`
      SELECT ${destinationOf} AS destination, count(*) AS n FROM messages m
      WHERE ${visibleInbox({ ...options, showPending: false })} AND m.seen = 0
      GROUP BY destination
    `.pipe(
      Effect.map(
        (rows) =>
          new Map(rows.map((row) => [row.destination as SenderDestination, row.n] as const)),
      ),
      orDie,
    );

  const bundles = (destination: SenderDestination, options: ListOptions = {}) =>
    sql<{
      readonly sender: string;
      readonly id: string;
      readonly subject: string;
      readonly date: string;
      readonly from_json: string;
      readonly n: number;
      readonly unread: number;
    }>`
      SELECT sender, id, subject, date, from_json, n, unread FROM (
        SELECT m.sender, m.id, m.subject, m.date, m.from_json,
          count(*) OVER bundle AS n, sum(m.seen = 0) OVER bundle AS unread,
          row_number() OVER (PARTITION BY m.sender ORDER BY m.date DESC, m.uid DESC) AS position
        FROM messages m
        WHERE ${visibleInbox(options)} AND ${destinationOf} = ${destination}
        WINDOW bundle AS (PARTITION BY m.sender)
      ) WHERE position = 1 ORDER BY date DESC
    `.pipe(
      Effect.map((rows) =>
        rows.map((row): SenderBundle => {
          const from = decodeAddresses(row.from_json)[0];
          return {
            address: row.sender,
            name: from?.name.trim() ?? "",
            count: row.n,
            unread: row.unread,
            latestMessageId: row.id as MessageId,
            latestSubject: row.subject,
            latestAt: row.date as IsoDateTime,
          };
        }),
      ),
      orDie,
    );

  const addressMatches = (column: string, patterns: ReadonlyArray<string>) =>
    sql`EXISTS (
      SELECT 1 FROM json_each(${sql.literal(column)}) a
      WHERE ${sql.or(
        patterns.flatMap((pattern) => [
          sql`a.value ->> 'name' LIKE ${pattern} ESCAPE '\\'`,
          sql`a.value ->> 'address' LIKE ${pattern} ESCAPE '\\'`,
        ]),
      )}
    )`;

  const termMatches = (term: string) => {
    const patterns = likeVariants(term).map(likePattern);
    const like = (column: string) =>
      patterns.map((pattern) => sql`${sql.literal(column)} LIKE ${pattern} ESCAPE '\\'`);
    return sql.or([
      ...like("m.subject"),
      ...like("m.snippet"),
      ...like("b.text"),
      addressMatches("m.from_json", patterns),
      addressMatches("m.to_json", patterns),
      addressMatches("m.cc_json", patterns),
    ]);
  };

  const searchMessages = (filter: MessageSearch) => {
    const conditions = [sql`1 = 1`];
    if (filter.accountId !== undefined) conditions.push(sql`m.account_id = ${filter.accountId}`);
    if (filter.mailboxId !== undefined) conditions.push(sql`m.mailbox_id = ${filter.mailboxId}`);
    if (filter.skipTrashAndJunk === true) conditions.push(sql`f.role NOT IN ('trash', 'junk')`);
    if (filter.unreadOnly === true) conditions.push(sql`m.seen = 0`);
    if (filter.attachmentsOnly === true) conditions.push(sql`m.has_attachments = 1`);
    if (filter.onlyIds !== undefined) conditions.push(sql`${sql.in("m.id", filter.onlyIds)}`);
    if (filter.since !== undefined) conditions.push(sql`m.date >= ${filter.since}`);
    if (filter.until !== undefined) conditions.push(sql`m.date <= ${filter.until}`);
    if (filter.after !== undefined)
      conditions.push(
        sql`(m.date, m.uid, m.id) < (${filter.after.date}, ${filter.after.uid}, ${filter.after.id})`,
      );
    const terms = searchWords(filter.query ?? "").map(termMatches);
    const text = terms.length === 0 ? sql`1 = 1` : sql`${sql.and(terms)}`;
    const alsoIds = filter.alsoIds ?? [];
    conditions.push(alsoIds.length === 0 ? text : sql`(${text} OR ${sql.in("m.id", alsoIds)})`);
    const matching = sql`
      FROM messages m JOIN mailboxes f ON f.id = m.mailbox_id
      LEFT JOIN message_bodies b ON b.message_id = m.id
      WHERE ${sql.and(conditions)}
    `;
    return (
      filter.oncePerMessage === true
        ? sql<MessageRow>`
            SELECT * FROM (
              SELECT m.*, row_number() OVER (
                PARTITION BY m.account_id, coalesce(m.message_id, m.id)
                ORDER BY CASE f.role WHEN 'inbox' THEN 0 WHEN 'all' THEN 2 WHEN 'flagged' THEN 2 ELSE 1 END,
                  m.date DESC, m.uid DESC, m.id DESC
              ) AS copy
              ${matching}
            ) WHERE copy = 1 ORDER BY date DESC, uid DESC, id DESC LIMIT ${filter.limit}
          `
        : sql<MessageRow>`
            SELECT m.* ${matching} ORDER BY m.date DESC, m.uid DESC, m.id DESC LIMIT ${filter.limit}
          `
    ).pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );
  };

  const countMessages = (scope: ListScope) =>
    sql<{
      readonly n: number;
    }>`SELECT count(*) AS n FROM messages m WHERE ${localFilter(scope)}`.pipe(
      Effect.map((rows) => rows[0]?.n ?? 0),
      orDie,
    );

  const getMessage = (id: MessageId) =>
    sql<MessageRow>`SELECT * FROM messages WHERE id = ${id}`.pipe(
      Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), toMessage)),
      orDie,
    );

  const findReceived = (accountId: AccountId, messageIdHeader: string) =>
    sql<MessageRow>`
      SELECT m.* FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
      WHERE m.account_id = ${accountId} AND m.message_id = ${messageIdHeader}
        AND b.role NOT IN ('sent', 'drafts')
      ORDER BY m.found, m.date DESC, m.uid DESC LIMIT 1
    `.pipe(
      Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), toMessage)),
      orDie,
    );

  const getBody = (id: MessageId) =>
    sql<BodyRow>`SELECT text, html, references_json, attachments_json, unsubscribe_json FROM message_bodies WHERE message_id = ${id}`.pipe(
      Effect.map((rows) =>
        Option.map(Option.fromNullishOr(rows[0]), (row): StoredBody => ({
          text: row.text,
          html: row.html,
          references: decodeStrings(row.references_json),
          attachments: decodeAttachments(row.attachments_json),
          unsubscribe: decodeTarget(row.unsubscribe_json),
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
            unsubscribe_json: body.unsubscribe === null ? null : JSON.stringify(body.unsubscribe),
            fetched_at: new Date().toISOString(),
          })}`;
          yield* sql`UPDATE messages SET snippet = ${snippet} WHERE id = ${id}`;
        }),
      )
      .pipe(orDie);

  const messagesWithoutBody = (mailboxId: MailboxId, limit: number) =>
    sql<MessageRow>`
      SELECT m.* FROM messages m LEFT JOIN message_bodies b ON b.message_id = m.id
      WHERE m.mailbox_id = ${mailboxId} AND m.found = 0 AND b.message_id IS NULL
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

  const inboxMessagesAbove = (mailboxId: MailboxId, uid: number) =>
    sql<MessageRow>`
      SELECT * FROM messages WHERE mailbox_id = ${mailboxId} AND found = 0 AND uid > ${uid} ORDER BY uid
    `.pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );

  const untriagedFilter = (options: ListOptions) =>
    options.hideScreened === true
      ? sql`${scopeFilter({ _tag: "allInboxes" })} AND t.message_id IS NULL AND ${screenedFilter}`
      : sql`${scopeFilter({ _tag: "allInboxes" })} AND t.message_id IS NULL`;

  const untriagedInbox = (limit: number, options: ListOptions = {}) =>
    sql<MessageRow>`
      SELECT m.* FROM messages m LEFT JOIN message_triage t ON t.message_id = m.id
      WHERE ${untriagedFilter(options)}
      ORDER BY m.date DESC, m.uid DESC LIMIT ${limit}
    `.pipe(
      Effect.map((rows) => rows.map(toMessage)),
      orDie,
    );

  const countUntriagedInbox = (options: ListOptions = {}) =>
    sql<{ readonly n: number }>`
      SELECT count(*) AS n FROM messages m LEFT JOIN message_triage t ON t.message_id = m.id
      WHERE ${untriagedFilter(options)}
    `.pipe(
      Effect.map((rows) => rows[0]?.n ?? 0),
      orDie,
    );

  const saveTriage = (
    entries: ReadonlyArray<MessageTriage & { readonly ruleId?: string | null }>,
  ) =>
    sql
      .withTransaction(
        Effect.forEach(
          entries,
          (entry) => sql`
            INSERT INTO message_triage (message_id, category, reason, provider, triaged_at, rule_id)
            SELECT ${entry.messageId}, ${entry.category}, ${entry.reason}, ${entry.provider}, ${entry.triagedAt}, ${entry.ruleId ?? null}
            WHERE EXISTS (SELECT 1 FROM messages WHERE id = ${entry.messageId})
            ON CONFLICT (message_id) DO UPDATE SET
              category = excluded.category,
              reason = excluded.reason,
              provider = excluded.provider,
              triaged_at = excluded.triaged_at,
              rule_id = coalesce(excluded.rule_id, message_triage.rule_id)
          `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const saveTriageAnswers = (answers: {
    readonly labels: ReadonlyArray<StoredTriage>;
    readonly rules: ReadonlyArray<RulePick>;
    readonly picks: ReadonlyArray<RulePick>;
  }) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          if (answers.labels.length > 0) yield* saveTriage(answers.labels);
          for (const entry of answers.rules) {
            yield* sql`UPDATE message_triage SET rule_id = ${entry.ruleId} WHERE message_id = ${entry.messageId}`;
          }
          const pickedAt = iso(new Date());
          for (const entry of answers.picks) {
            yield* sql`
              INSERT INTO triage_rule_picks (message_id, rule_id, picked_at)
              SELECT ${entry.messageId}, ${entry.ruleId}, ${pickedAt}
              WHERE EXISTS (SELECT 1 FROM messages WHERE id = ${entry.messageId})
              ON CONFLICT (message_id) DO UPDATE SET
                rule_id = excluded.rule_id,
                picked_at = excluded.picked_at
            `;
          }
        }),
      )
      .pipe(orDie);

  const rulePicksAmong = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed(new Map<MessageId, string>())
      : sql<{ readonly message_id: string; readonly rule_id: string }>`
          SELECT message_id, rule_id FROM triage_rule_picks WHERE ${sql.in("message_id", ids)}
        `.pipe(
          Effect.map(
            (rows) =>
              new Map(rows.map((row) => [row.message_id as MessageId, row.rule_id] as const)),
          ),
          orDie,
        );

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

  const listWaitingFollowUps = (now: IsoDateTime) =>
    sql<{
      readonly id: string;
      readonly account_id: string;
      readonly subject: string;
      readonly recipients_json: string;
      readonly sent_at: string;
      readonly remind_at: string;
      readonly message_id: string | null;
    }>`
      SELECT f.id, f.account_id, f.subject, f.recipients_json, f.sent_at, f.remind_at, (
        SELECT m.id FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
        WHERE m.message_id = f.message_id_header AND m.account_id = f.account_id
          AND b.role = 'sent'
        ORDER BY m.date DESC LIMIT 1
      ) AS message_id
      FROM follow_ups f WHERE f.status = 'waiting' ORDER BY f.remind_at
    `.pipe(
      Effect.map((rows) =>
        rows.map((row): WaitingFollowUp => ({
          id: row.id as FollowUpId,
          accountId: row.account_id as AccountId,
          subject: row.subject,
          to: decodeAddresses(row.recipients_json),
          sentAt: row.sent_at as IsoDateTime,
          remindAt: row.remind_at as IsoDateTime,
          due: row.remind_at <= now,
          messageId: row.message_id as MessageId | null,
        })),
      ),
      orDie,
    );

  const listFollowUps = (now: IsoDateTime) =>
    listWaitingFollowUps(now).pipe(
      Effect.map((entries) =>
        entries.map(({ messageId: _messageId, ...followUp }): FollowUp => followUp),
      ),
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

  const repliesTo = (
    accountId: AccountId | Statement.Fragment,
    messageIdHeader: string | Statement.Fragment,
  ) => sql`
    SELECT m.date FROM messages m
    JOIN mailboxes b ON b.id = m.mailbox_id
    LEFT JOIN message_bodies mb ON mb.message_id = m.id
    WHERE m.account_id = ${accountId}
      AND b.role NOT IN ('sent', 'drafts')
      AND m.sender NOT IN (SELECT lower(trim(email)) FROM accounts)
      AND (m.in_reply_to = ${messageIdHeader}
        OR instr(coalesce(mb.references_json, ''), json_quote(${messageIdHeader})) > 0)
  `;

  const markRepliedFollowUps = (now: IsoDateTime) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql<{ readonly id: string }>`
            SELECT f.id FROM follow_ups f WHERE f.status = 'waiting' AND EXISTS (
              ${repliesTo(sql.literal("f.account_id"), sql.literal("f.message_id_header"))}
                AND m.found = 0 AND (f.added_at IS NULL OR m.date > f.added_at)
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

  const latestReplyTo = (accountId: AccountId, messageIdHeader: string) =>
    sql<{ readonly date: string | null }>`
      SELECT max(r.date) AS date FROM (${repliesTo(accountId, messageIdHeader)}) r
    `.pipe(
      Effect.map((rows) => (rows[0]?.date ?? null) as IsoDateTime | null),
      orDie,
    );

  const waitForReply = (entry: NewFollowUp & { readonly addedAt: IsoDateTime }) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql<{ readonly id: string }>`
            SELECT id FROM follow_ups
            WHERE account_id = ${entry.accountId}
              AND message_id_header = ${entry.messageIdHeader} AND status = 'waiting'
            LIMIT 1
          `;
          const existing = rows[0];
          if (existing !== undefined) {
            yield* sql`UPDATE follow_ups SET remind_at = ${entry.remindAt}, added_at = ${entry.addedAt}
              WHERE id = ${existing.id}`;
            return existing.id as FollowUpId;
          }
          yield* sql`INSERT INTO follow_ups ${sql.insert({
            id: entry.id,
            account_id: entry.accountId,
            message_id_header: entry.messageIdHeader,
            subject: entry.subject,
            recipients_json: JSON.stringify(entry.to),
            sent_at: entry.sentAt,
            remind_at: entry.remindAt,
            status: "waiting",
            added_at: entry.addedAt,
          })}`;
          return entry.id;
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

  const findMutedConversation = (accountId: AccountId, headers: ReadonlyArray<string>) =>
    headers.length === 0
      ? Effect.succeed(Option.none<ConversationId>())
      : sql<{ readonly id: string }>`
          SELECT c.id FROM muted_conversations c JOIN muted_message_ids x ON x.conversation_id = c.id
          WHERE c.account_id = ${accountId} AND ${sql.in("x.message_id_header", headers)} LIMIT 1
        `.pipe(
          Effect.map((rows) =>
            Option.map(Option.fromNullishOr(rows[0]), (row) => row.id as ConversationId),
          ),
          orDie,
        );

  const createMutedConversation = (entry: {
    readonly id: ConversationId;
    readonly accountId: AccountId;
    readonly subject: string;
    readonly mutedAt: IsoDateTime;
  }) =>
    sql`INSERT INTO muted_conversations ${sql.insert({
      id: entry.id,
      account_id: entry.accountId,
      subject: entry.subject,
      muted_at: entry.mutedAt,
    })}`.pipe(Effect.asVoid, orDie);

  const addMutedMessageIds = (conversationId: ConversationId, headers: ReadonlyArray<string>) =>
    Effect.forEach(
      headers,
      (header) => sql`
        INSERT INTO muted_message_ids (conversation_id, message_id_header)
        VALUES (${conversationId}, ${header}) ON CONFLICT DO NOTHING
      `,
      { discard: true },
    ).pipe(orDie);

  const deleteMutedConversation = (id: ConversationId) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ readonly n: number }>`
        SELECT count(*) AS n FROM muted_conversations WHERE id = ${id}
      `;
      if ((rows[0]?.n ?? 0) === 0) return false;
      yield* sql`DELETE FROM muted_conversations WHERE id = ${id}`;
      return true;
    }).pipe(orDie);

  const listMutedConversations = Effect.gen(function* () {
    const conversations = yield* sql<{
      readonly id: string;
      readonly account_id: string;
      readonly subject: string;
      readonly muted_at: string;
    }>`SELECT * FROM muted_conversations ORDER BY muted_at DESC`;
    const links = yield* sql<{ readonly conversation_id: string; readonly id: string }>`
      SELECT DISTINCT x.conversation_id, m.id FROM muted_message_ids x
      JOIN muted_conversations c ON c.id = x.conversation_id
      JOIN messages m ON m.account_id = c.account_id AND m.message_id = x.message_id_header
    `;
    return conversations.map((row): MutedConversation => ({
      id: row.id as ConversationId,
      accountId: row.account_id as AccountId,
      subject: row.subject,
      mutedAt: row.muted_at as IsoDateTime,
      messageIds: links
        .filter((link) => link.conversation_id === row.id)
        .map((link) => link.id as MessageId),
    }));
  }).pipe(orDie);

  const mutedInboxMessages = sql<{
    readonly id: string;
    readonly message_id: string | null;
    readonly in_reply_to: string | null;
    readonly account_id: string;
    readonly seen: number;
    readonly conversation_id: string;
  }>`
    SELECT DISTINCT m.id, m.message_id, m.in_reply_to, m.account_id, m.seen, c.id AS conversation_id
    FROM messages m
    JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
    JOIN muted_conversations c ON c.account_id = m.account_id
    LEFT JOIN message_bodies mb ON mb.message_id = m.id
    WHERE m.found = 0 AND EXISTS (
      SELECT 1 FROM muted_message_ids x
      WHERE x.conversation_id = c.id AND (
        x.message_id_header = m.message_id
        OR x.message_id_header = m.in_reply_to
        OR instr(coalesce(mb.references_json, ''), json_quote(x.message_id_header)) > 0
      )
    )
  `.pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        id: row.id as MessageId,
        accountId: row.account_id as AccountId,
        seen: row.seen === 1,
        headers: [row.message_id, row.in_reply_to].filter((value) => value !== null),
        conversationId: row.conversation_id as ConversationId,
      })),
    ),
    orDie,
  );

  const findWatchedConversation = (accountId: AccountId, headers: ReadonlyArray<string>) =>
    headers.length === 0
      ? Effect.succeed(Option.none<ConversationId>())
      : sql<{ readonly id: string }>`
          SELECT c.id FROM watched_conversations c
          JOIN watched_message_ids x ON x.conversation_id = c.id
          WHERE c.account_id = ${accountId} AND ${sql.in("x.message_id_header", headers)} LIMIT 1
        `.pipe(
          Effect.map((rows) =>
            Option.map(Option.fromNullishOr(rows[0]), (row) => row.id as ConversationId),
          ),
          orDie,
        );

  const createWatchedConversation = (entry: {
    readonly id: ConversationId;
    readonly accountId: AccountId;
    readonly subject: string;
    readonly watchedAt: IsoDateTime;
  }) =>
    sql`INSERT INTO watched_conversations ${sql.insert({
      id: entry.id,
      account_id: entry.accountId,
      subject: entry.subject,
      watched_at: entry.watchedAt,
    })}`.pipe(Effect.asVoid, orDie);

  const addWatchedMessageIds = (conversationId: ConversationId, headers: ReadonlyArray<string>) =>
    Effect.forEach(
      headers,
      (header) => sql`
        INSERT INTO watched_message_ids (conversation_id, message_id_header)
        VALUES (${conversationId}, ${header}) ON CONFLICT DO NOTHING
      `,
      { discard: true },
    ).pipe(orDie);

  const deleteWatchedConversation = (id: ConversationId) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ readonly n: number }>`
        SELECT count(*) AS n FROM watched_conversations WHERE id = ${id}
      `;
      if ((rows[0]?.n ?? 0) === 0) return false;
      yield* sql`DELETE FROM watched_conversations WHERE id = ${id}`;
      return true;
    }).pipe(orDie);

  const listWatchedConversations = Effect.gen(function* () {
    const conversations = yield* sql<{
      readonly id: string;
      readonly account_id: string;
      readonly subject: string;
      readonly watched_at: string;
    }>`SELECT * FROM watched_conversations ORDER BY watched_at DESC`;
    const links = yield* sql<{ readonly conversation_id: string; readonly id: string }>`
      SELECT DISTINCT x.conversation_id, m.id FROM watched_message_ids x
      JOIN watched_conversations c ON c.id = x.conversation_id
      JOIN messages m ON m.account_id = c.account_id AND m.message_id = x.message_id_header
    `;
    return conversations.map((row): WatchedConversation => ({
      id: row.id as ConversationId,
      accountId: row.account_id as AccountId,
      subject: row.subject,
      watchedAt: row.watched_at as IsoDateTime,
      messageIds: links
        .filter((link) => link.conversation_id === row.id)
        .map((link) => link.id as MessageId),
    }));
  }).pipe(orDie);

  const watchedAmong = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed([])
      : sql<{
          readonly id: string;
          readonly message_id: string | null;
          readonly in_reply_to: string | null;
          readonly conversation_id: string;
        }>`
          SELECT DISTINCT m.id, m.message_id, m.in_reply_to, c.id AS conversation_id
          FROM messages m
          JOIN watched_conversations c ON c.account_id = m.account_id
          LEFT JOIN message_bodies mb ON mb.message_id = m.id
          WHERE ${sql.in("m.id", ids)} AND EXISTS (
            SELECT 1 FROM watched_message_ids x
            WHERE x.conversation_id = c.id AND (
              x.message_id_header = m.message_id
              OR x.message_id_header = m.in_reply_to
              OR instr(coalesce(mb.references_json, ''), json_quote(x.message_id_header)) > 0
            )
          )
        `.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              id: row.id as MessageId,
              headers: [row.message_id, row.in_reply_to].filter((value) => value !== null),
              conversationId: row.conversation_id as ConversationId,
            })),
          ),
          orDie,
        );

  const triageAmong = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed(new Map<MessageId, StoredTriage>())
      : sql<{
          readonly message_id: string;
          readonly category: string;
          readonly reason: string;
          readonly provider: string;
          readonly triaged_at: string;
          readonly rule_id: string | null;
        }>`SELECT * FROM message_triage WHERE ${sql.in("message_id", ids)}`.pipe(
          Effect.map(
            (rows) =>
              new Map(
                rows.map(
                  (row) =>
                    [
                      row.message_id as MessageId,
                      {
                        messageId: row.message_id as MessageId,
                        category: row.category as MessageTriage["category"],
                        reason: row.reason,
                        provider: row.provider as MessageTriage["provider"],
                        triagedAt: row.triaged_at as IsoDateTime,
                        ruleId: row.rule_id,
                      } satisfies StoredTriage,
                    ] as const,
                ),
              ),
          ),
          orDie,
        );

  const findMailboxByRole = (accountId: AccountId, role: MailboxRole) =>
    listMailboxes(accountId).pipe(
      Effect.map((mailboxes) =>
        Option.fromNullishOr(
          mailboxes.find((mailbox) => mailbox.role === role) ??
            (role === "archive" ? mailboxes.find((mailbox) => mailbox.role === "all") : undefined),
        ),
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

  const unsubscribeRequestedAt = (address: string) =>
    sql<{
      readonly requested_at: string;
    }>`SELECT requested_at FROM unsubscribe_requests WHERE address = ${address}`.pipe(
      Effect.map((rows) => (rows[0]?.requested_at ?? null) as IsoDateTime | null),
      orDie,
    );

  const recordUnsubscribe = (address: string, method: "oneClick" | "mail", at: IsoDateTime) =>
    sql`
      INSERT INTO unsubscribe_requests (address, method, requested_at)
      VALUES (${address}, ${method}, ${at})
      ON CONFLICT (address) DO UPDATE SET method = excluded.method,
        requested_at = excluded.requested_at
    `.pipe(Effect.asVoid, orDie);

  const toDetail = (
    message: StoredMessage,
    body: StoredBody,
    unsubscribeRequested: IsoDateTime | null = null,
  ): MessageDetail => ({
    summary: message.summary,
    messageIdHeader: message.messageIdHeader,
    inReplyTo: message.inReplyTo,
    references: body.references,
    replyTo: message.replyTo,
    text: body.text,
    html: body.html,
    attachments: body.attachments,
    unsubscribe:
      body.unsubscribe === null
        ? null
        : {
            method: body.unsubscribe.method,
            target: targetLabel(body.unsubscribe),
            requestedAt: unsubscribeRequested,
          },
  });

  return {
    listAccounts,
    getAccount,
    findAccount,
    insertAccount,
    deleteAccount,
    setSignature,
    setColor,
    setSyncStatus,
    recordPass,
    listAccountHealth,
    listMailboxes,
    getMailbox,
    replaceFolders,
    updateMailboxState,
    markSynced,
    clearMessages,
    uidBounds,
    senderHasMailIn,
    sendersIn,
    upsertHeaders,
    storeFound,
    messagesAt,
    foundIn,
    setUidValidity,
    reconcileFlags,
    setLocalFlags,
    listMessages,
    pendingIn,
    unreadIds,
    unreadByDestination,
    bundles,
    searchMessages,
    countMessages,
    getMessage,
    findReceived,
    getMessages,
    deleteMessages,
    findMailboxByRole,
    findMutedConversation,
    createMutedConversation,
    addMutedMessageIds,
    deleteMutedConversation,
    listMutedConversations,
    mutedInboxMessages,
    findWatchedConversation,
    createWatchedConversation,
    addWatchedMessageIds,
    deleteWatchedConversation,
    listWatchedConversations,
    watchedAmong,
    triageAmong,
    rulePicksAmong,
    saveTriageAnswers,
    sendersAmong,
    setAutomationUid,
    clearAutomationUids,
    handledInboxIdsAbove,
    markHandled,
    insertFollowUp,
    listFollowUps,
    listWaitingFollowUps,
    dismissFollowUp,
    markRepliedFollowUps,
    latestReplyTo,
    waitForReply,
    countFollowUpsDueBetween,
    snooze,
    unsnooze,
    listSnoozes,
    takeDueSnoozes,
    inboxMessagesAbove,
    untriagedInbox,
    countUntriagedInbox,
    saveTriage,
    listTriage,
    adjustCounts,
    getBody,
    saveBody,
    messagesWithoutBody,
    toDetail,
    unsubscribeRequestedAt,
    recordUnsubscribe,
  };
});

export class MailStore extends Context.Service<MailStore, Effect.Success<typeof make>>()(
  "kinglet/mail/MailStore",
) {
  static readonly layer = Layer.effect(MailStore, make);
}
