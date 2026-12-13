import {
  Address,
  SCREENED_OUT_FOLDER,
  normalizeSender,
  type AccountId,
  type AgentProviderKind,
  type IsoDateTime,
  type MailboxId,
  type MessageId,
  type ScreenedSender,
  type ScreenerSummary,
  type SenderCategory,
  type SenderDecision,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

export type DecisionSource = "user" | "screened" | "grandfathered" | "contacted" | "reply";

export interface AutoDecision {
  readonly address: string;
  readonly name: string;
  readonly decision: SenderDecision;
  readonly source: DecisionSource;
}

export interface UndecidedMessage {
  readonly id: MessageId;
  readonly accountId: AccountId;
  readonly mailboxId: MailboxId;
  readonly sender: string;
  readonly name: string;
  readonly belowMark: boolean;
  readonly isReply: boolean;
  readonly current: "pending" | null;
}

export interface SuggestionInput {
  readonly address: string;
  readonly name: string;
  readonly messageCount: number;
  readonly samples: ReadonlyArray<{ readonly subject: string; readonly snippet: string }>;
}

export interface SavedSuggestion {
  readonly address: string;
  readonly category: SenderCategory;
  readonly reason: string;
  readonly provider: AgentProviderKind;
  readonly suggestedAt: IsoDateTime;
}

export interface MessageRef {
  readonly id: MessageId;
  readonly accountId: AccountId;
  readonly mailboxId: MailboxId;
}

interface SenderRow {
  readonly address: string;
  readonly name: string;
  readonly decision: string;
  readonly decided_at: string;
  readonly suggestion_category: string | null;
  readonly suggestion_reason: string | null;
  readonly suggestion_provider: string | null;
  readonly suggested_at: string | null;
}

const decodeAddresses = (text: string) =>
  Schema.decodeUnknownSync(Schema.Array(Address))(JSON.parse(text));

const decodeReferences = (text: string | null) =>
  text === null ? [] : Schema.decodeUnknownSync(Schema.Array(Schema.String))(JSON.parse(text));

const LOOKUP_CHUNK = 500;

const chunks = <A>(items: ReadonlyArray<A>, size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, index * size + size),
  );

const firstName = (fromJson: string) => decodeAddresses(fromJson)[0]?.name.trim() ?? "";

const SAMPLE_COUNT = 3;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orDie = Effect.orDie;

  const ownAddresses = sql`(SELECT lower(trim(email)) FROM accounts)`;
  const sentRecipients = sql`
    SELECT lower(trim(json_extract(j.value, '$.address'))) AS address
    FROM messages u JOIN mailboxes ub ON ub.id = u.mailbox_id AND ub.role = 'sent', json_each(u.to_json) j
    UNION
    SELECT lower(trim(json_extract(j.value, '$.address'))) AS address
    FROM messages u JOIN mailboxes ub ON ub.id = u.mailbox_id AND ub.role = 'sent', json_each(u.cc_json) j
  `;
  const screenedMailbox = sql`(b.role = 'inbox' OR b.path = ${SCREENED_OUT_FOLDER})`;

  const ownAddressList = sql<{ readonly email: string }>`SELECT email FROM accounts`.pipe(
    Effect.map((rows) => new Set(rows.map((row) => normalizeSender(row.email)))),
    orDie,
  );

  const clearMarks = sql`DELETE FROM screener_marks`.pipe(Effect.asVoid, orDie);

  const markNewInboxes = sql`
    INSERT INTO screener_marks (mailbox_id, uid)
    SELECT b.id, coalesce((SELECT max(uid) FROM messages WHERE mailbox_id = b.id), 0)
    FROM mailboxes b
    WHERE b.role = 'inbox' AND b.last_synced_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM screener_marks k WHERE k.mailbox_id = b.id)
  `.pipe(Effect.asVoid, orDie);

  const grandfather = (now: IsoDateTime) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const before = yield* sql<{ readonly n: number }>`
            SELECT count(*) AS n FROM senders WHERE decision = 'allowed'
          `;
          yield* sql`
            INSERT INTO senders (address, name, decision, decided_at, source)
            SELECT address, '', 'allowed', ${now}, 'grandfathered' FROM (
              SELECT m.sender AS address FROM messages m WHERE m.sender <> ''
              UNION
              ${sentRecipients}
            ) WHERE address IS NOT NULL AND address <> '' AND address NOT IN ${ownAddresses}
            ON CONFLICT (address) DO NOTHING
          `;
          const after = yield* sql<{ readonly n: number }>`
            SELECT count(*) AS n FROM senders WHERE decision = 'allowed'
          `;
          return (after[0]?.n ?? 0) - (before[0]?.n ?? 0);
        }),
      )
      .pipe(orDie);

  const sentMessageIds = (accountIds: ReadonlyArray<string>, messageIds: ReadonlyArray<string>) =>
    Effect.forEach(
      chunks(messageIds, LOOKUP_CHUNK),
      (chunk) => sql<{ readonly account_id: string; readonly message_id: string }>`
        SELECT u.account_id, u.message_id
        FROM messages u JOIN mailboxes ub ON ub.id = u.mailbox_id AND ub.role = 'sent'
        WHERE ${sql.in("u.message_id", chunk)} AND ${sql.in("u.account_id", accountIds)}
      `,
    ).pipe(
      Effect.map(
        (groups) => new Set(groups.flat().map((row) => `${row.account_id}\n${row.message_id}`)),
      ),
    );

  const undecidedInboxMessages = Effect.gen(function* () {
    const rows = yield* sql<{
      readonly id: string;
      readonly account_id: string;
      readonly mailbox_id: string;
      readonly sender: string;
      readonly from_json: string;
      readonly below_mark: number;
      readonly in_reply_to: string | null;
      readonly references_json: string | null;
      readonly current: string | null;
    }>`
      SELECT m.id, m.account_id, m.mailbox_id, m.sender, m.from_json, s.decision AS current,
        m.uid <= k.uid AS below_mark, m.in_reply_to, mb.references_json
      FROM messages m
      JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
      JOIN screener_marks k ON k.mailbox_id = m.mailbox_id
      LEFT JOIN message_bodies mb ON mb.message_id = m.id
      LEFT JOIN senders s ON s.address = m.sender
      WHERE m.sender <> '' AND (s.address IS NULL OR s.decision = 'pending')
      ORDER BY m.date, m.uid
    `;
    const referenced = rows.map((row) => [
      ...(row.in_reply_to === null ? [] : [row.in_reply_to]),
      ...decodeReferences(row.references_json),
    ]);
    const known =
      rows.length === 0
        ? new Set<string>()
        : yield* sentMessageIds(
            [...new Set(rows.map((row) => row.account_id))],
            [...new Set(referenced.flat())],
          );
    return rows.map((row, index): UndecidedMessage => ({
      id: row.id as MessageId,
      accountId: row.account_id as AccountId,
      mailboxId: row.mailbox_id as MailboxId,
      sender: row.sender,
      name: firstName(row.from_json),
      belowMark: row.below_mark === 1,
      isReply: (referenced[index] ?? []).some((id) => known.has(`${row.account_id}\n${id}`)),
      current: row.current === "pending" ? "pending" : null,
    }));
  }).pipe(orDie);

  const contacted = (addresses: ReadonlyArray<string>) =>
    addresses.length === 0
      ? Effect.succeed(new Set<string>())
      : sql<{ readonly address: string }>`
          SELECT DISTINCT address FROM (${sentRecipients})
          WHERE ${sql.in("address", addresses)} AND address NOT IN ${ownAddresses}
        `.pipe(
          Effect.map((rows) => new Set(rows.map((row) => row.address))),
          orDie,
        );

  const autoDecide = (entries: ReadonlyArray<AutoDecision>, now: IsoDateTime) =>
    sql
      .withTransaction(
        Effect.forEach(
          entries,
          (entry) => sql`
            INSERT INTO senders (address, name, decision, decided_at, source)
            VALUES (${entry.address}, ${entry.name}, ${entry.decision}, ${now}, ${entry.source})
            ON CONFLICT (address) DO UPDATE SET
              decision = excluded.decision, decided_at = excluded.decided_at, source = excluded.source
            WHERE senders.decision = 'pending' AND excluded.decision <> 'pending'
          `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const recordContacted = (addresses: ReadonlyArray<string>, now: IsoDateTime) =>
    Effect.gen(function* () {
      const own = yield* ownAddressList;
      yield* autoDecide(
        [
          ...new Set(
            addresses.map(normalizeSender).filter((address) => address !== "" && !own.has(address)),
          ),
        ].map((address) => ({ address, name: "", decision: "allowed", source: "contacted" })),
        now,
      );
    });

  const userDecide = (
    addresses: ReadonlyArray<string>,
    decision: "allowed" | "denied",
    now: IsoDateTime,
  ) =>
    sql
      .withTransaction(
        Effect.forEach(
          addresses,
          (address) => sql`
            INSERT INTO senders (address, name, decision, decided_at, source)
            VALUES (${address}, '', ${decision}, ${now}, 'user')
            ON CONFLICT (address) DO UPDATE SET
              decision = excluded.decision, decided_at = excluded.decided_at, source = 'user'
          `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const decisionOf = (address: string) =>
    sql<{
      readonly decision: string;
    }>`SELECT decision FROM senders WHERE address = ${address}`.pipe(
      Effect.map((rows) => (rows[0]?.decision ?? null) as SenderDecision | null),
      orDie,
    );

  const listSenders = (decision: "pending" | "denied") =>
    Effect.gen(function* () {
      const senders = yield* sql<SenderRow>`SELECT * FROM senders WHERE decision = ${decision}`;
      const messages = yield* sql<{
        readonly id: string;
        readonly sender: string;
        readonly subject: string;
        readonly date: string;
        readonly from_json: string;
      }>`
        SELECT m.id, m.sender, m.subject, m.date, m.from_json
        FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
        JOIN senders s ON s.address = m.sender AND s.decision = ${decision}
        WHERE ${screenedMailbox}
        ORDER BY m.date DESC, m.uid DESC
      `;
      const bySender = new Map<string, Array<(typeof messages)[number]>>();
      for (const message of messages) {
        const list = bySender.get(message.sender) ?? [];
        list.push(message);
        bySender.set(message.sender, list);
      }
      const result = senders.map((row): ScreenedSender & { readonly latest: string } => {
        const list = bySender.get(row.address) ?? [];
        const named = list.map((message) => firstName(message.from_json)).find((n) => n !== "");
        return {
          address: row.address,
          name: named ?? row.name,
          decision: row.decision as SenderDecision,
          decidedAt: row.decided_at as IsoDateTime,
          suggestion:
            row.suggestion_category === null
              ? null
              : {
                  category: row.suggestion_category as SenderCategory,
                  reason: row.suggestion_reason ?? "",
                  provider: (row.suggestion_provider ?? "claude") as AgentProviderKind,
                  suggestedAt: (row.suggested_at ?? row.decided_at) as IsoDateTime,
                },
          messageCount: list.length,
          samples: list.slice(0, SAMPLE_COUNT).map((message) => ({
            messageId: message.id as MessageId,
            subject: message.subject,
            date: message.date as IsoDateTime,
          })),
          latest: list[0]?.date ?? row.decided_at,
        };
      });
      return result
        .filter((sender) => decision === "denied" || sender.messageCount > 0)
        .toSorted((a, b) => b.latest.localeCompare(a.latest))
        .map(({ latest: _latest, ...sender }): ScreenedSender => sender);
    }).pipe(orDie);

  const summary = sql<{
    readonly pending: number;
    readonly denied: number;
    readonly grandfathered: number;
  }>`
    SELECT
      (SELECT count(*) FROM senders s WHERE s.decision = 'pending' AND EXISTS (
        SELECT 1 FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
        WHERE m.sender = s.address AND b.role = 'inbox')) AS pending,
      (SELECT count(*) FROM senders WHERE decision = 'denied') AS denied,
      (SELECT count(*) FROM senders WHERE decision = 'allowed' AND source = 'grandfathered') AS grandfathered
  `.pipe(
    Effect.map((rows): ScreenerSummary => ({
      pending: rows[0]?.pending ?? 0,
      denied: rows[0]?.denied ?? 0,
      grandfathered: rows[0]?.grandfathered ?? 0,
    })),
    orDie,
  );

  const hidden = sql`m.sender <> '' AND NOT EXISTS (
    SELECT 1 FROM senders s WHERE s.address = m.sender AND s.decision = 'allowed')`;

  const hiddenUnreadByInbox = sql<{ readonly mailbox_id: string; readonly n: number }>`
    SELECT m.mailbox_id, count(*) AS n FROM messages m
    JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
    WHERE m.seen = 0 AND ${hidden}
    GROUP BY m.mailbox_id
  `.pipe(
    Effect.map((rows) => new Map(rows.map((row) => [row.mailbox_id as MailboxId, row.n] as const))),
    orDie,
  );

  const hiddenAmong = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed(new Set<MessageId>())
      : sql<{ readonly id: string }>`
          SELECT m.id FROM messages m WHERE ${sql.in("m.id", ids)} AND ${hidden}
        `.pipe(
          Effect.map((rows) => new Set(rows.map((row) => row.id as MessageId))),
          orDie,
        );

  const toRefs = (
    rows: ReadonlyArray<{
      readonly id: string;
      readonly account_id: string;
      readonly mailbox_id: string;
    }>,
  ) =>
    rows.map((row): MessageRef => ({
      id: row.id as MessageId,
      accountId: row.account_id as AccountId,
      mailboxId: row.mailbox_id as MailboxId,
    }));

  const deniedInboxMessages = sql<{
    readonly id: string;
    readonly account_id: string;
    readonly mailbox_id: string;
  }>`
    SELECT m.id, m.account_id, m.mailbox_id FROM messages m
    JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
    JOIN senders s ON s.address = m.sender AND s.decision = 'denied'
  `.pipe(Effect.map(toRefs), orDie);

  const screenedOutMessagesOf = (addresses: ReadonlyArray<string>) =>
    addresses.length === 0
      ? Effect.succeed([] as ReadonlyArray<MessageRef>)
      : sql<{ readonly id: string; readonly account_id: string; readonly mailbox_id: string }>`
          SELECT m.id, m.account_id, m.mailbox_id FROM messages m
          JOIN mailboxes b ON b.id = m.mailbox_id AND b.path = ${SCREENED_OUT_FOLDER}
          WHERE ${sql.in("m.sender", addresses)}
        `.pipe(Effect.map(toRefs), orDie);

  const unsuggested = sql`s.decision = 'pending' AND s.suggestion_category IS NULL AND EXISTS (
    SELECT 1 FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
    WHERE m.sender = s.address AND b.role = 'inbox')`;

  const unsuggestedPending = (limit: number) =>
    Effect.gen(function* () {
      const senders = yield* sql<{ readonly address: string }>`
        SELECT s.address FROM senders s WHERE ${unsuggested} ORDER BY s.decided_at DESC LIMIT ${limit}
      `;
      const addresses = senders.map((row) => row.address);
      if (addresses.length === 0) return [] as ReadonlyArray<SuggestionInput>;
      const messages = yield* sql<{
        readonly sender: string;
        readonly subject: string;
        readonly snippet: string;
        readonly from_json: string;
      }>`
        SELECT m.sender, m.subject, m.snippet, m.from_json FROM messages m
        JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
        WHERE ${sql.in("m.sender", addresses)} ORDER BY m.date DESC
      `;
      return addresses.map((address): SuggestionInput => {
        const list = messages.filter((message) => message.sender === address);
        return {
          address,
          name: list.map((message) => firstName(message.from_json)).find((n) => n !== "") ?? "",
          messageCount: list.length,
          samples: list
            .slice(0, SAMPLE_COUNT)
            .map((message) => ({ subject: message.subject, snippet: message.snippet })),
        };
      });
    }).pipe(orDie);

  const countUnsuggestedPending = sql<{ readonly n: number }>`
    SELECT count(*) AS n FROM senders s WHERE ${unsuggested}
  `.pipe(
    Effect.map((rows) => rows[0]?.n ?? 0),
    orDie,
  );

  const saveSuggestions = (entries: ReadonlyArray<SavedSuggestion>) =>
    sql
      .withTransaction(
        Effect.forEach(
          entries,
          (entry) => sql`
            UPDATE senders SET suggestion_category = ${entry.category},
              suggestion_reason = ${entry.reason}, suggestion_provider = ${entry.provider},
              suggested_at = ${entry.suggestedAt}
            WHERE address = ${entry.address}
          `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  return {
    ownAddresses: ownAddressList,
    clearMarks,
    markNewInboxes,
    grandfather,
    undecidedInboxMessages,
    contacted,
    autoDecide,
    recordContacted,
    userDecide,
    decisionOf,
    listSenders,
    summary,
    hiddenUnreadByInbox,
    hiddenAmong,
    deniedInboxMessages,
    screenedOutMessagesOf,
    unsuggestedPending,
    countUnsuggestedPending,
    saveSuggestions,
  };
});

export class SenderStore extends Context.Service<SenderStore, Effect.Success<typeof make>>()(
  "kinglet/mail/SenderStore",
) {
  static readonly layer = Layer.effect(SenderStore, make);
}
