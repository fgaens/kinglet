import {
  DRAFT_FIELD_MAX,
  DRAFT_LIMIT,
  DRAFT_TEXT_MAX_BYTES,
  DraftError,
  draftMode,
  draftPreview,
  parseAddressList,
  type AccountId,
  type DeviceId,
  type Draft,
  type DraftContent,
  type DraftCopy,
  type DraftCopyReason,
  type DraftId,
  type DraftSaved,
  type DraftSummary,
  type IsoDateTime,
  type MessageId,
  type SavedDraft,
  type SendResult,
} from "@kinglet/contracts";
import { Clock, Context, Duration, Effect, Layer, Option, Schedule, Schema } from "effect";
import { SqlClient } from "effect/sql";
import * as NodeCrypto from "node:crypto";
import { newMessageId } from "./compose/buildMime.ts";
import { MailEvents } from "./MailEvents.ts";
import { MailStore } from "./MailStore.ts";

export const DRAFT_TOMBSTONE_KEPT: Duration.Input = "30 days";
export const DRAFT_PURGE_EVERY: Duration.Input = "24 hours";

export interface DraftAuthor {
  readonly on: string;
  readonly by: DeviceId | null;
}

type DraftState = "open" | "sending" | "sent" | "discarded";

interface Row {
  readonly id: string;
  readonly account_id: string;
  readonly version: number;
  readonly state: DraftState;
  readonly to_text: string;
  readonly cc_text: string;
  readonly bcc_text: string;
  readonly subject: string;
  readonly body: string;
  readonly follow_up_days: number | null;
  readonly reply_to_message_id: string | null;
  readonly reply_message_id_header: string | null;
  readonly reply_references: string | null;
  readonly content_hash: string;
  readonly copy_of: string | null;
  readonly copy_reason: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly updated_on: string;
  readonly send_message_id_header: string | null;
  readonly send_stage: string | null;
  readonly send_uncertain: number;
  readonly sent_rejected: string | null;
  readonly ended_at: string | null;
  readonly copy_on: string | null;
  readonly copy_at: string | null;
}

export interface SendingDraft {
  readonly id: DraftId;
  readonly accountId: AccountId;
  readonly stage: "prepared" | "submitted";
  readonly messageIdHeader: string | null;
}

export interface RecipientProblem {
  readonly reason: "noRecipients" | "invalidAddress";
  readonly message: string;
  readonly invalid: ReadonlyArray<string>;
}

export type DraftClaim =
  | { readonly _tag: "sent"; readonly id: DraftId; readonly result: SendResult }
  | { readonly _tag: "sending"; readonly id: DraftId }
  | {
      readonly _tag: "invalid";
      readonly saved: DraftSaved;
      readonly problem: RecipientProblem;
    }
  | {
      readonly _tag: "claimed";
      readonly saved: DraftSaved;
      readonly draft: Draft;
      readonly messageIdHeader: string;
    };

const decodeStrings = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

const strings = (json: string | null): ReadonlyArray<string> =>
  json === null ? [] : Option.getOrElse(decodeStrings(json), (): ReadonlyArray<string> => []);

export const draftContentHash = (content: DraftContent) =>
  NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([
        content.accountId,
        content.to,
        content.cc,
        content.bcc,
        content.subject,
        content.text,
        content.replyToMessageId,
        content.followUpDays,
      ]),
    )
    .digest("hex");

const fieldLabels = [
  ["to", "To field"],
  ["cc", "Cc field"],
  ["bcc", "Bcc field"],
  ["subject", "subject"],
] as const;

export const draftSizeProblem = (content: DraftContent) => {
  if (Buffer.byteLength(content.text, "utf8") > DRAFT_TEXT_MAX_BYTES) {
    return "This draft is too long to save (over 256 KB)";
  }
  for (const [field, label] of fieldLabels) {
    if ([...content[field]].length > DRAFT_FIELD_MAX) {
      return `The ${label} is too long to save (over 10,000 characters)`;
    }
  }
  return null;
};

export const recipientProblem = (content: DraftContent): RecipientProblem | null => {
  const lists = [content.to, content.cc, content.bcc].map(parseAddressList);
  const invalid = lists.flatMap((list) => list.invalid);
  if (invalid.length > 0) {
    return { reason: "invalidAddress", message: `Invalid address: ${invalid.join(", ")}`, invalid };
  }
  if (lists.every((list) => list.addresses.length === 0)) {
    return { reason: "noRecipients", message: "Add at least one recipient", invalid: [] };
  }
  return null;
};

const copyOf = (row: Row): DraftCopy | null =>
  row.copy_of === null || row.copy_reason === null
    ? null
    : {
        of: row.copy_of as DraftId,
        reason: row.copy_reason as DraftCopyReason,
        on: row.copy_on ?? row.updated_on,
        at: (row.copy_at ?? row.created_at) as IsoDateTime,
      };

const replyHeadersOf = (row: Row) =>
  row.reply_to_message_id === null
    ? null
    : {
        messageIdHeader: row.reply_message_id_header,
        references: [...strings(row.reply_references)],
      };

const toSaved = (row: Row): SavedDraft => ({
  id: row.id as DraftId,
  accountId: row.account_id as AccountId,
  to: row.to_text,
  cc: row.cc_text,
  bcc: row.bcc_text,
  subject: row.subject,
  text: row.body,
  replyToMessageId: row.reply_to_message_id as MessageId | null,
  replyHeaders: replyHeadersOf(row),
  followUpDays: row.follow_up_days,
  version: row.version,
  updatedAt: row.updated_at as IsoDateTime,
  updatedOn: row.updated_on,
  copy: copyOf(row),
  sendUncertain: row.send_uncertain === 1,
});

const toSummary = (row: Row): DraftSummary => ({
  id: row.id as DraftId,
  version: row.version,
  accountId: row.account_id as AccountId,
  to: row.to_text,
  subject: row.subject,
  preview: draftPreview(row.body),
  mode: draftMode({
    replyToMessageId: row.reply_to_message_id as MessageId | null,
    subject: row.subject,
  }),
  replyTo:
    row.reply_to_message_id === null
      ? null
      : {
          messageId: row.reply_to_message_id as MessageId,
          messageIdHeader: row.reply_message_id_header,
        },
  updatedAt: row.updated_at as IsoDateTime,
  updatedOn: row.updated_on,
  copy: copyOf(row),
  sendUncertain: row.send_uncertain === 1,
});

const toDraft = (content: DraftContent, row: Row): Draft => {
  const headers = replyHeadersOf(row);
  return {
    accountId: content.accountId,
    to: parseAddressList(content.to).addresses,
    cc: parseAddressList(content.cc).addresses,
    bcc: parseAddressList(content.bcc).addresses,
    subject: content.subject,
    text: content.text,
    replyToMessageId: content.replyToMessageId,
    ...(headers === null ? {} : { replyHeaders: headers }),
    ...(content.followUpDays === null ? {} : { followUpDays: content.followUpDays }),
  };
};

const iso = (millis: number) => new Date(millis).toISOString() as IsoDateTime;

interface Applied {
  readonly saved: DraftSaved;
  readonly changed: boolean;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const mail = yield* MailStore;
  const events = yield* MailEvents;
  const keptMillis = Duration.toMillis(DRAFT_TOMBSTONE_KEPT);

  const select = sql`
    SELECT d.*, o.updated_on AS copy_on, COALESCE(o.ended_at, o.updated_at) AS copy_at
    FROM drafts d LEFT JOIN drafts o ON o.id = d.copy_of
  `;

  const byId = (id: DraftId) =>
    sql<Row>`SELECT * FROM (${select}) WHERE id = ${id}`.pipe(
      Effect.map((rows) => Option.fromNullishOr(rows[0])),
    );

  const copyFor = (stored: Row, hash: string) =>
    sql<Row>`
      SELECT * FROM (${select})
      WHERE copy_of = ${stored.id} AND content_hash = ${hash} AND state != 'discarded'
      ORDER BY created_at DESC, id DESC LIMIT 1
    `.pipe(Effect.map((rows) => Option.fromNullishOr(rows[0])));

  const savedOf = (row: Row): DraftSaved => ({
    id: row.id as DraftId,
    version: row.version,
    updatedAt: row.updated_at as IsoDateTime,
    copy: copyOf(row),
  });

  const needsCopy = (stored: Row, baseVersion: number, hash: string) =>
    stored.content_hash === hash
      ? stored.state === "discarded"
      : !(stored.state === "open" && stored.version === baseVersion);

  const accountEmail = (accountId: AccountId) =>
    sql<{ readonly email: string }>`SELECT email FROM accounts WHERE id = ${accountId}`.pipe(
      Effect.flatMap((rows) =>
        rows[0] === undefined
          ? Effect.fail(
              new DraftError({
                reason: "account",
                message: "This account is no longer in Kinglet. Choose another From.",
              }),
            )
          : Effect.succeed(rows[0].email),
      ),
    );

  const requireRoom = sql<{ readonly n: number }>`
    SELECT count(*) AS n FROM drafts WHERE state IN ('open', 'sending')
  `.pipe(
    Effect.flatMap((rows) =>
      (rows[0]?.n ?? 0) >= DRAFT_LIMIT
        ? Effect.fail(
            new DraftError({
              reason: "tooMany",
              message: "Too many drafts. Delete some in Drafts.",
            }),
          )
        : Effect.void,
    ),
  );

  const replyHeadersFor = (content: DraftContent, stored: Row | null) =>
    Effect.gen(function* () {
      if (content.replyToMessageId === null) return { header: null, references: null };
      if (stored !== null && stored.reply_to_message_id === content.replyToMessageId) {
        return { header: stored.reply_message_id_header, references: stored.reply_references };
      }
      const fallback = content.replyHeaders?.references ?? [];
      const message = yield* mail.getMessage(content.replyToMessageId);
      if (Option.isNone(message)) {
        return {
          header: content.replyHeaders?.messageIdHeader ?? null,
          references: JSON.stringify(fallback),
        };
      }
      const body = yield* mail.getBody(message.value.summary.id);
      return {
        header: message.value.messageIdHeader,
        references: JSON.stringify(
          Option.match(body, { onNone: () => fallback, onSome: (value) => value.references }),
        ),
      };
    });

  const insert = (
    id: DraftId,
    content: DraftContent,
    author: DraftAuthor,
    at: IsoDateTime,
    origin: { readonly row: Row; readonly reason: DraftCopyReason } | null,
  ) =>
    Effect.gen(function* () {
      const headers = yield* replyHeadersFor(content, origin?.row ?? null);
      yield* sql`
        INSERT INTO drafts (
          id, account_id, version, state, to_text, cc_text, bcc_text, subject, body,
          follow_up_days, reply_to_message_id, reply_message_id_header, reply_references,
          content_hash, copy_of, copy_reason, created_at, updated_at, updated_on, updated_by
        ) VALUES (
          ${id}, ${content.accountId}, 1, 'open', ${content.to}, ${content.cc}, ${content.bcc},
          ${content.subject}, ${content.text}, ${content.followUpDays},
          ${content.replyToMessageId}, ${headers.header}, ${headers.references},
          ${draftContentHash(content)}, ${origin?.row.id ?? null}, ${origin?.reason ?? null},
          ${at}, ${at}, ${author.on}, ${author.by}
        )
      `;
    });

  const update = (stored: Row, content: DraftContent, author: DraftAuthor, at: IsoDateTime) =>
    Effect.gen(function* () {
      const headers = yield* replyHeadersFor(content, stored);
      yield* sql`
        UPDATE drafts SET
          account_id = ${content.accountId}, version = version + 1, to_text = ${content.to},
          cc_text = ${content.cc}, bcc_text = ${content.bcc}, subject = ${content.subject},
          body = ${content.text}, follow_up_days = ${content.followUpDays},
          reply_to_message_id = ${content.replyToMessageId},
          reply_message_id_header = ${headers.header}, reply_references = ${headers.references},
          content_hash = ${draftContentHash(content)}, updated_at = ${at},
          updated_on = ${author.on}, updated_by = ${author.by}
        WHERE id = ${stored.id}
      `;
    });

  const copyReason = (state: DraftState): DraftCopyReason =>
    state === "open" ? "changed" : state === "discarded" ? "discarded" : "sent";

  const makeCopy = (stored: Row, content: DraftContent, author: DraftAuthor, at: IsoDateTime) =>
    Effect.gen(function* () {
      yield* requireRoom;
      const reason = copyReason(stored.state);
      const id = NodeCrypto.randomUUID() as DraftId;
      yield* insert(id, content, author, at, { row: stored, reason });
      const saved: DraftSaved = {
        id,
        version: 1,
        updatedAt: at,
        copy: {
          of: stored.id as DraftId,
          reason,
          on: stored.updated_on,
          at: (stored.ended_at ?? stored.updated_at) as IsoDateTime,
        },
      };
      return { saved, changed: true } satisfies Applied;
    });

  const applySave = (
    id: DraftId,
    baseVersion: number,
    content: DraftContent,
    author: DraftAuthor,
    at: IsoDateTime,
  ) =>
    Effect.gen(function* () {
      const problem = draftSizeProblem(content);
      if (problem !== null) return yield* new DraftError({ reason: "tooLarge", message: problem });
      const found = yield* byId(id);
      if (Option.isSome(found) && found.value.content_hash === draftContentHash(content)) {
        const stored = found.value;
        const saved: DraftSaved = {
          id,
          version: stored.version,
          updatedAt: stored.updated_at as IsoDateTime,
          copy: null,
        };
        return { saved, changed: false } satisfies Applied;
      }
      yield* accountEmail(content.accountId);
      if (Option.isNone(found)) {
        yield* requireRoom;
        yield* insert(id, content, author, at, null);
        return {
          saved: { id, version: 1, updatedAt: at, copy: null },
          changed: true,
        } satisfies Applied;
      }
      const stored = found.value;
      if (stored.state === "open" && stored.version === baseVersion) {
        yield* update(stored, content, author, at);
        const saved: DraftSaved = { id, version: stored.version + 1, updatedAt: at, copy: null };
        return { saved, changed: true } satisfies Applied;
      }
      const existing = yield* copyFor(stored, draftContentHash(content));
      if (Option.isSome(existing)) {
        return { saved: savedOf(existing.value), changed: false } satisfies Applied;
      }
      return yield* makeCopy(stored, content, author, at);
    });

  const publish = (id: DraftId, version: number | null) =>
    events.publish({ _tag: "DraftsChanged", id, version });

  const now = Effect.map(Clock.currentTimeMillis, iso);

  const transaction = <A, E>(effect: Effect.Effect<A, E>) =>
    sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", (error) => Effect.die(error)));

  const save = Effect.fn("DraftStore.save")(function* (
    id: DraftId,
    baseVersion: number,
    content: DraftContent,
    author: DraftAuthor,
  ) {
    const at = yield* now;
    const applied = yield* transaction(applySave(id, baseVersion, content, author, at));
    if (applied.changed) yield* publish(applied.saved.id, applied.saved.version);
    return applied.saved;
  });

  const claim = Effect.fn("DraftStore.claim")(function* (
    id: DraftId,
    baseVersion: number,
    content: DraftContent,
    author: DraftAuthor,
  ) {
    const at = yield* now;
    const outcome = yield* transaction(
      Effect.gen(function* () {
        const hash = draftContentHash(content);
        const original = yield* byId(id);
        const existing =
          Option.isSome(original) && needsCopy(original.value, baseVersion, hash)
            ? yield* copyFor(original.value, hash)
            : Option.none<Row>();
        const found = Option.isSome(existing) ? existing : original;
        const target = Option.isSome(existing) ? (existing.value.id as DraftId) : id;
        const same = Option.isSome(found) && found.value.content_hash === hash;
        if (same && found.value.state === "sent") {
          const claim: DraftClaim = {
            _tag: "sent",
            id: target,
            result: {
              messageIdHeader: found.value.send_message_id_header ?? "",
              rejected: [...strings(found.value.sent_rejected)],
            },
          };
          return { claim, changed: null };
        }
        if (same && found.value.state === "sending") {
          return { claim: { _tag: "sending", id: target } satisfies DraftClaim, changed: null };
        }
        const applied: Applied = Option.isSome(existing)
          ? yield* accountEmail(content.accountId).pipe(
              Effect.as({ saved: savedOf(existing.value), changed: false }),
            )
          : same && found.value.state === "discarded"
            ? yield* accountEmail(content.accountId).pipe(
                Effect.andThen(makeCopy(found.value, content, author, at)),
              )
            : yield* applySave(id, baseVersion, content, author, at);
        const problem = recipientProblem(content);
        if (problem !== null) {
          return {
            claim: { _tag: "invalid", saved: applied.saved, problem } satisfies DraftClaim,
            changed: applied.changed ? applied.saved : null,
          };
        }
        const email = yield* accountEmail(content.accountId);
        const messageIdHeader = newMessageId(email);
        yield* sql`
          UPDATE drafts SET state = 'sending', send_stage = 'prepared',
            send_message_id_header = ${messageIdHeader}, updated_on = ${author.on},
            updated_by = ${author.by}
          WHERE id = ${applied.saved.id}
        `;
        const row = yield* byId(applied.saved.id);
        if (Option.isNone(row)) return yield* Effect.die("The claimed draft is gone");
        const claim: DraftClaim = {
          _tag: "claimed",
          saved: applied.saved,
          draft: toDraft(content, row.value),
          messageIdHeader,
        };
        return { claim, changed: applied.saved };
      }),
    );
    if (outcome.changed !== null) yield* publish(outcome.changed.id, outcome.changed.version);
    return outcome.claim;
  });

  const markSubmitted = (id: DraftId) =>
    sql`
      UPDATE drafts SET send_stage = 'submitted' WHERE id = ${id} AND state = 'sending'
    `.pipe(Effect.asVoid, Effect.orDie);

  const markSent = Effect.fn("DraftStore.markSent")(function* (
    id: DraftId,
    rejected: ReadonlyArray<string>,
  ) {
    const at = yield* now;
    yield* sql`
      UPDATE drafts SET state = 'sent', sent_rejected = ${JSON.stringify(rejected)},
        send_stage = NULL, send_uncertain = 0, to_text = '', cc_text = '', bcc_text = '',
        subject = '', body = '', ended_at = ${at}
      WHERE id = ${id} AND state = 'sending'
    `.pipe(Effect.orDie);
    yield* publish(id, null);
  });

  const reopen = Effect.fn("DraftStore.reopen")(function* (id: DraftId, uncertain: boolean) {
    yield* sql`
      UPDATE drafts SET state = 'open', send_stage = NULL,
        send_uncertain = ${uncertain ? 1 : 0} OR send_uncertain
      WHERE id = ${id} AND state = 'sending'
    `.pipe(Effect.orDie);
    const row = yield* byId(id).pipe(Effect.orDie);
    if (Option.isSome(row)) yield* publish(id, row.value.version);
  });

  const discard = Effect.fn("DraftStore.discard")(function* (id: DraftId, author: DraftAuthor) {
    const at = yield* now;
    const ended = yield* sql<{ readonly id: string }>`
      UPDATE drafts SET state = 'discarded', to_text = '', cc_text = '', bcc_text = '',
        subject = '', body = '', ended_at = ${at}, updated_on = ${author.on},
        updated_by = ${author.by}
      WHERE id = ${id} AND state = 'open'
      RETURNING id
    `.pipe(Effect.orDie);
    if (ended.length > 0) yield* publish(id, null);
  });

  const list = sql<Row>`
    SELECT * FROM (${select}) WHERE state = 'open' ORDER BY updated_at DESC, id
  `.pipe(
    Effect.map((rows) => rows.map(toSummary)),
    Effect.orDie,
  );

  const get = (id: DraftId) =>
    byId(id).pipe(
      Effect.map((row) =>
        Option.filter(row, (value) => value.state === "open" || value.state === "sending"),
      ),
      Effect.map(Option.map(toSaved)),
      Effect.orDie,
    );

  const sending = sql<Row>`SELECT * FROM (${select}) WHERE state = 'sending'`.pipe(
    Effect.map((rows) =>
      rows.map((row): SendingDraft => ({
        id: row.id as DraftId,
        accountId: row.account_id as AccountId,
        stage: row.send_stage === "submitted" ? "submitted" : "prepared",
        messageIdHeader: row.send_message_id_header,
      })),
    ),
    Effect.orDie,
  );

  const purge = Effect.gen(function* () {
    const cutoff = iso((yield* Clock.currentTimeMillis) - keptMillis);
    yield* sql`
      DELETE FROM drafts WHERE state IN ('sent', 'discarded') AND ended_at <= ${cutoff}
    `;
  }).pipe(Effect.orDie);

  yield* purge;
  yield* purge.pipe(
    Effect.repeat(Schedule.spaced(DRAFT_PURGE_EVERY)),
    Effect.delay(DRAFT_PURGE_EVERY),
    Effect.forkScoped,
  );

  return {
    list,
    get,
    save,
    claim,
    markSubmitted,
    markSent,
    reopen,
    discard,
    sending,
    purge,
  };
});

export class DraftStore extends Context.Service<DraftStore, Effect.Success<typeof make>>()(
  "kinglet/mail/DraftStore",
) {
  static readonly layer = Layer.effect(DraftStore, make);
}
