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
  type SenderDestination,
  type SenderInfo,
  type SenderNotify,
  type SenderSuggestion,
  DEFAULT_DESTINATION,
  SENDER_CATEGORIES,
  destinationForCategory,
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
  readonly messageIdHeader: string | null;
}

interface SenderRow {
  readonly address: string;
  readonly name: string;
  readonly decision: string | null;
  readonly decided_at: string | null;
  readonly destination: string | null;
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

const suggestionOf = (row: {
  readonly suggestion_category: string | null;
  readonly suggestion_reason: string | null;
  readonly suggestion_provider: string | null;
  readonly suggested_at: string | null;
}): SenderSuggestion | null =>
  row.suggestion_category === null
    ? null
    : {
        category: row.suggestion_category as SenderCategory,
        reason: row.suggestion_reason ?? "",
        provider: (row.suggestion_provider ?? "claude") as AgentProviderKind,
        suggestedAt: (row.suggested_at ?? new Date(0).toISOString()) as IsoDateTime,
      };

const PROPOSAL_CATEGORIES = SENDER_CATEGORIES.filter((category) => {
  const destination = destinationForCategory(category);
  return destination !== null && destination !== DEFAULT_DESTINATION;
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orDie = Effect.orDie;

  const ownAddresses = sql`(SELECT lower(trim(email)) FROM accounts)`;
  const sentRecipients = sql`
    SELECT lower(trim(json_extract(j.value, '$.address'))) AS address
    FROM messages u JOIN mailboxes ub ON ub.id = u.mailbox_id AND ub.role = 'sent', json_each(u.to_json) j
    WHERE u.found = 0
    UNION
    SELECT lower(trim(json_extract(j.value, '$.address'))) AS address
    FROM messages u JOIN mailboxes ub ON ub.id = u.mailbox_id AND ub.role = 'sent', json_each(u.cc_json) j
    WHERE u.found = 0
  `;
  const screenedMailbox = sql`(b.role = 'inbox' OR b.path = ${SCREENED_OUT_FOLDER})`;

  const ownAddressList = sql<{ readonly email: string }>`SELECT email FROM accounts`.pipe(
    Effect.map((rows) => new Set(rows.map((row) => normalizeSender(row.email)))),
    orDie,
  );

  const clearMarks = sql`DELETE FROM screener_marks`.pipe(Effect.asVoid, orDie);

  const markNewInboxes = sql`
    INSERT INTO screener_marks (mailbox_id, uid)
    SELECT b.id, coalesce((SELECT max(uid) FROM messages WHERE mailbox_id = b.id AND found = 0), 0)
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
              SELECT m.sender AS address FROM messages m WHERE m.sender <> '' AND m.found = 0
              UNION
              ${sentRecipients}
            ) WHERE address IS NOT NULL AND address <> '' AND address NOT IN ${ownAddresses}
            ON CONFLICT (address) DO UPDATE SET
              decision = excluded.decision, decided_at = excluded.decided_at, source = excluded.source
            WHERE senders.decision IS NULL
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
        WHERE u.found = 0 AND ${sql.in("u.message_id", chunk)} AND ${sql.in("u.account_id", accountIds)}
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
      WHERE m.sender <> '' AND m.found = 0 AND (s.decision IS NULL OR s.decision = 'pending')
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
            WHERE senders.decision IS NULL
              OR (senders.decision = 'pending' AND excluded.decision <> 'pending')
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
        readonly can_unsubscribe: number;
      }>`
        SELECT m.id, m.sender, m.subject, m.date, m.from_json,
          coalesce((SELECT json_extract(x.unsubscribe_json, '$.method') IN ('oneClick', 'mail')
            FROM message_bodies x WHERE x.message_id = m.id), 0) AS can_unsubscribe
        FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
        JOIN senders s ON s.address = m.sender AND s.decision = ${decision}
        WHERE m.found = 0 AND ${screenedMailbox}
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
          destination: (row.destination ?? DEFAULT_DESTINATION) as SenderDestination,
          suggestion: suggestionOf(row),
          messageCount: list.length,
          samples: list.slice(0, SAMPLE_COUNT).map((message) => ({
            messageId: message.id as MessageId,
            subject: message.subject,
            date: message.date as IsoDateTime,
          })),
          unsubscribeMessageId: (list.find((message) => message.can_unsubscribe === 1)?.id ??
            null) as MessageId | null,
          latest: list[0]?.date ?? row.decided_at ?? "",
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
        WHERE m.sender = s.address AND m.found = 0 AND b.role = 'inbox')) AS pending,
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

  const pending = sql`m.id IN (SELECT message_id FROM mail_arrivals
    WHERE released_at IS NULL AND message_id IS NOT NULL)`;

  const hiddenUnreadByInbox = (screened: boolean) =>
    sql<{ readonly mailbox_id: string; readonly n: number }>`
      SELECT m.mailbox_id, count(*) AS n FROM messages m
      JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
      WHERE m.seen = 0 AND m.found = 0 AND (${screened ? sql`(${hidden}) OR ${pending}` : pending})
      GROUP BY m.mailbox_id
    `.pipe(
      Effect.map(
        (rows) => new Map(rows.map((row) => [row.mailbox_id as MailboxId, row.n] as const)),
      ),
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

  const deniedAmong = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed(new Set<MessageId>())
      : sql<{ readonly id: string }>`
          SELECT m.id FROM messages m JOIN senders s ON s.address = m.sender
          WHERE ${sql.in("m.id", ids)} AND m.sender <> '' AND s.decision = 'denied'
        `.pipe(
          Effect.map((rows) => new Set(rows.map((row) => row.id as MessageId))),
          orDie,
        );

  const toRefs = (
    rows: ReadonlyArray<{
      readonly id: string;
      readonly account_id: string;
      readonly mailbox_id: string;
      readonly message_id: string | null;
    }>,
  ) =>
    rows.map((row): MessageRef => ({
      id: row.id as MessageId,
      accountId: row.account_id as AccountId,
      mailboxId: row.mailbox_id as MailboxId,
      messageIdHeader: row.message_id,
    }));

  const deniedInboxMessages = sql<{
    readonly id: string;
    readonly account_id: string;
    readonly mailbox_id: string;
    readonly message_id: string | null;
  }>`
    SELECT m.id, m.account_id, m.mailbox_id, m.message_id FROM messages m
    JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
    JOIN senders s ON s.address = m.sender AND s.decision = 'denied'
    WHERE m.found = 0
  `.pipe(Effect.map(toRefs), orDie);

  const screenedOutMessagesOf = (addresses: ReadonlyArray<string>) =>
    addresses.length === 0
      ? Effect.succeed([] as ReadonlyArray<MessageRef>)
      : sql<{
          readonly id: string;
          readonly account_id: string;
          readonly mailbox_id: string;
          readonly message_id: string | null;
        }>`
          SELECT m.id, m.account_id, m.mailbox_id, m.message_id FROM messages m
          JOIN mailboxes b ON b.id = m.mailbox_id AND b.path = ${SCREENED_OUT_FOLDER}
          WHERE m.found = 0 AND ${sql.in("m.sender", addresses)}
        `.pipe(Effect.map(toRefs), orDie);

  const unsuggested = sql`s.decision = 'pending' AND s.suggestion_category IS NULL AND EXISTS (
    SELECT 1 FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
    WHERE m.sender = s.address AND m.found = 0 AND b.role = 'inbox')`;

  const unsuggestedPending = (limit: number) =>
    Effect.gen(function* () {
      const senders = yield* sql<{ readonly address: string }>`
        SELECT s.address FROM senders s WHERE ${unsuggested} ORDER BY s.decided_at DESC LIMIT ${limit}
      `;
      const addresses = senders.map((row) => row.address);
      if (addresses.length === 0) return [] as ReadonlyArray<SuggestionInput>;
      return yield* suggestionInputs(addresses);
    }).pipe(orDie);

  const suggestionInputs = (addresses: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const messages = yield* sql<{
        readonly sender: string;
        readonly subject: string;
        readonly snippet: string;
        readonly from_json: string;
      }>`
        SELECT m.sender, m.subject, m.snippet, m.from_json FROM messages m
        JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
        WHERE m.found = 0 AND ${sql.in("m.sender", addresses)} ORDER BY m.date DESC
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
            INSERT INTO senders (address, name, suggestion_category, suggestion_reason,
              suggestion_provider, suggested_at)
            VALUES (${entry.address}, '', ${entry.category}, ${entry.reason}, ${entry.provider},
              ${entry.suggestedAt})
            ON CONFLICT (address) DO UPDATE SET suggestion_category = excluded.suggestion_category,
              suggestion_reason = excluded.suggestion_reason,
              suggestion_provider = excluded.suggestion_provider,
              suggested_at = excluded.suggested_at
          `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const setDestination = (
    addresses: ReadonlyArray<string>,
    destination: SenderDestination,
    now: IsoDateTime,
  ) =>
    sql
      .withTransaction(
        Effect.forEach(
          addresses,
          (address) => sql`
            INSERT INTO senders (address, name, destination, destination_at)
            VALUES (${address}, '', ${destination}, ${now})
            ON CONFLICT (address) DO UPDATE SET
              destination = excluded.destination, destination_at = excluded.destination_at
          `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const setNotify = (addresses: ReadonlyArray<string>, notify: SenderNotify, now: IsoDateTime) =>
    sql
      .withTransaction(
        Effect.forEach(
          addresses,
          (address) =>
            notify === "default"
              ? sql`UPDATE senders SET notify = NULL, notify_at = ${now} WHERE address = ${address}`
              : sql`
                  INSERT INTO senders (address, name, notify, notify_at)
                  VALUES (${address}, '', ${notify}, ${now})
                  ON CONFLICT (address) DO UPDATE SET
                    notify = excluded.notify, notify_at = excluded.notify_at
                `,
          { discard: true },
        ),
      )
      .pipe(orDie);

  const notifyOf = (address: string) =>
    sql<{
      readonly notify: string | null;
    }>`SELECT notify FROM senders WHERE address = ${address}`.pipe(
      Effect.map((rows) => (rows[0]?.notify ?? "default") as SenderNotify),
      orDie,
    );

  const routingAmong = (ids: ReadonlyArray<MessageId>) =>
    ids.length === 0
      ? Effect.succeed(
          new Map<MessageId, { destination: SenderDestination; notify: SenderNotify }>(),
        )
      : sql<{
          readonly id: string;
          readonly destination: string | null;
          readonly notify: string | null;
        }>`
          SELECT m.id, s.destination, s.notify FROM messages m
          LEFT JOIN senders s ON s.address = m.sender AND m.sender <> ''
          WHERE ${sql.in("m.id", ids)}
        `.pipe(
          Effect.map(
            (rows) =>
              new Map(
                rows.map(
                  (row) =>
                    [
                      row.id as MessageId,
                      {
                        destination: (row.destination ?? DEFAULT_DESTINATION) as SenderDestination,
                        notify: (row.notify ?? "default") as SenderNotify,
                      },
                    ] as const,
                ),
              ),
          ),
          orDie,
        );

  const knownSenders = sql`
    SELECT address FROM senders
    UNION
    SELECT m.sender FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
    WHERE m.sender <> '' AND m.found = 0 AND ${screenedMailbox}
  `;

  const mailStats = sql`
    SELECT m.sender, count(*) AS n, sum(m.seen = 0) AS unread, max(m.date) AS latest
    FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id
    WHERE m.sender <> '' AND m.found = 0 AND ${screenedMailbox}
    GROUP BY m.sender
  `;

  const sendersPerDestination = sql<{ readonly destination: string; readonly n: number }>`
    SELECT coalesce(s.destination, 'imbox') AS destination, count(*) AS n
    FROM (${knownSenders}) k LEFT JOIN senders s ON s.address = k.address
    WHERE k.address NOT IN ${ownAddresses}
    GROUP BY 1
  `.pipe(
    Effect.map(
      (rows) => new Map(rows.map((row) => [row.destination as SenderDestination, row.n] as const)),
    ),
    orDie,
  );

  const proposalFilter = sql`s.destination IS NULL AND (s.decision IS NULL OR s.decision = 'allowed')
    AND ${sql.in("s.suggestion_category", PROPOSAL_CATEGORIES)}`;

  const countProposals = sql<{ readonly n: number }>`
    SELECT count(*) AS n FROM senders s WHERE ${proposalFilter}
  `.pipe(
    Effect.map((rows) => rows[0]?.n ?? 0),
    orDie,
  );

  const listAll = (input: {
    readonly query?: string | undefined;
    readonly destination?: SenderDestination | undefined;
    readonly proposals?: boolean | undefined;
    readonly customNotify?: boolean | undefined;
    readonly limit: number;
  }) =>
    Effect.gen(function* () {
      const conditions = [sql`k.address NOT IN ${ownAddresses}`];
      if (input.customNotify === true) conditions.push(sql`s.notify IS NOT NULL`);
      if (input.proposals === true)
        conditions.push(sql`s.address IS NOT NULL AND ${proposalFilter}`);
      if (input.destination !== undefined)
        conditions.push(sql`coalesce(s.destination, 'imbox') = ${input.destination}`);
      for (const term of (input.query ?? "").trim().toLowerCase().split(/\s+/)) {
        if (term === "") continue;
        const pattern = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        conditions.push(
          sql`(k.address LIKE ${pattern} ESCAPE '\\' OR lower(coalesce(s.name, '')) LIKE ${pattern} ESCAPE '\\'
            OR EXISTS (
              SELECT 1 FROM json_each(l.from_json) a
              WHERE lower(a.value ->> 'name') LIKE ${pattern} ESCAPE '\\'
            ))`,
        );
      }
      const from = sql`
        FROM (${knownSenders}) k
        LEFT JOIN senders s ON s.address = k.address
        LEFT JOIN (${mailStats}) t ON t.sender = k.address
        LEFT JOIN messages l ON l.id = (
          SELECT x.id FROM messages x WHERE x.sender = k.address AND x.found = 0
          ORDER BY x.date DESC LIMIT 1)
        WHERE ${sql.and(conditions)}
      `;
      const rows = yield* sql<
        Omit<SenderRow, "address" | "name"> & {
          readonly address: string;
          readonly name: string | null;
          readonly destination_at: string | null;
          readonly notify: string | null;
          readonly n: number | null;
          readonly unread: number | null;
          readonly latest: string | null;
          readonly from_json: string | null;
        }
      >`
        SELECT k.address, s.name, s.decision, s.decided_at, s.destination, s.destination_at,
          s.notify, s.suggestion_category, s.suggestion_reason, s.suggestion_provider, s.suggested_at,
          t.n, t.unread, t.latest, l.from_json
        ${from}
        ORDER BY t.latest IS NULL, t.latest DESC, k.address
        LIMIT ${input.limit}
      `;
      const total = yield* sql<{ readonly n: number }>`SELECT count(*) AS n ${from}`;
      return {
        total: total[0]?.n ?? 0,
        senders: rows.map((row): SenderInfo => ({
          address: row.address,
          name: (row.from_json === null ? "" : firstName(row.from_json)) || (row.name ?? ""),
          destination: (row.destination ?? DEFAULT_DESTINATION) as SenderDestination,
          destinationChosen: row.destination !== null,
          notify: (row.notify ?? "default") as SenderNotify,
          decision: row.decision as SenderDecision | null,
          suggestion: suggestionOf(row),
          messageCount: row.n ?? 0,
          unread: row.unread ?? 0,
          latestAt: row.latest as IsoDateTime | null,
        })),
      };
    }).pipe(orDie);

  const applyProposals = (now: IsoDateTime) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql<{ readonly address: string; readonly category: string }>`
            SELECT s.address, s.suggestion_category AS category FROM senders s WHERE ${proposalFilter}
          `;
          for (const row of rows) {
            const destination = destinationForCategory(row.category as SenderCategory);
            if (destination === null) continue;
            yield* sql`
              UPDATE senders SET destination = ${destination}, destination_at = ${now}
              WHERE address = ${row.address}
            `;
          }
          return rows.length;
        }),
      )
      .pipe(orDie);

  const destinationCandidates = sql`
    FROM (
      SELECT m.sender AS address, max(m.date) AS latest FROM messages m
      JOIN mailboxes b ON b.id = m.mailbox_id AND b.role = 'inbox'
      WHERE m.sender <> '' AND m.found = 0 AND m.sender NOT IN ${ownAddresses}
      GROUP BY m.sender
    ) c LEFT JOIN senders s ON s.address = c.address
    WHERE s.address IS NULL OR (s.destination IS NULL AND s.suggestion_category IS NULL
      AND (s.decision IS NULL OR s.decision = 'allowed'))
  `;

  const unsuggestedForDestinations = (limit: number) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ readonly address: string }>`
        SELECT c.address ${destinationCandidates} ORDER BY c.latest DESC LIMIT ${limit}
      `;
      const addresses = rows.map((row) => row.address);
      if (addresses.length === 0) return [] as ReadonlyArray<SuggestionInput>;
      return yield* suggestionInputs(addresses);
    }).pipe(orDie);

  const countUnsuggestedForDestinations = sql<{ readonly n: number }>`
    SELECT count(*) AS n ${destinationCandidates}
  `.pipe(
    Effect.map((rows) => rows[0]?.n ?? 0),
    orDie,
  );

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
    setDestination,
    setNotify,
    notifyOf,
    routingAmong,
    deniedAmong,
    sendersPerDestination,
    countProposals,
    applyProposals,
    listAll,
    unsuggestedForDestinations,
    countUnsuggestedForDestinations,
  };
});

export class SenderStore extends Context.Service<SenderStore, Effect.Success<typeof make>>()(
  "kinglet/mail/SenderStore",
) {
  static readonly layer = Layer.effect(SenderStore, make);
}
