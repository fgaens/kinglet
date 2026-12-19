import {
  AgentProviderKind,
  AssistantThread,
  QueuedMessage,
  RuntimeMode,
  ThreadItem,
  ThreadStatus,
  type IsoDateTime,
  type MailRuleId,
  type MessageId,
  type RuleRun,
  type ThreadId,
  type ThreadItemId,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Schema, Semaphore } from "effect";
import { SqlClient } from "effect/sql";
import * as NodeCrypto from "node:crypto";
import { emptyUsage, parseUsageState, publicUsage, type UsageState } from "./threadUsage.ts";

interface ThreadRow {
  readonly id: string;
  readonly provider: string;
  readonly mode: string;
  readonly title: string;
  readonly context_message_id: string | null;
  readonly rule_id: string | null;
  readonly status_json: string;
  readonly provider_session_id: string | null;
  readonly usage_json: string;
  readonly queue_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface StoredThread {
  readonly thread: AssistantThread;
  readonly providerSessionId: string | null;
}

const decodeStatus = Schema.decodeUnknownSync(Schema.fromJsonString(ThreadStatus));
const decodeItem = Schema.decodeUnknownSync(Schema.fromJsonString(ThreadItem));
const decodeProvider = Schema.decodeUnknownSync(AgentProviderKind);
const decodeMode = Schema.decodeUnknownSync(RuntimeMode);
const decodeQueue = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(QueuedMessage)));

const parseQueue = (json: string): ReadonlyArray<QueuedMessage> =>
  Option.getOrElse(decodeQueue(json), () => []);

const toThread = (row: ThreadRow): StoredThread => ({
  thread: {
    id: row.id as ThreadId,
    provider: decodeProvider(row.provider),
    mode: decodeMode(row.mode),
    title: row.title,
    contextMessageId: row.context_message_id as MessageId | null,
    ruleId: row.rule_id as MailRuleId | null,
    status: decodeStatus(row.status_json),
    usage: publicUsage(parseUsageState(row.usage_json)),
    queued: parseQueue(row.queue_json),
    createdAt: row.created_at as IsoDateTime,
    updatedAt: row.updated_at as IsoDateTime,
  },
  providerSessionId: row.provider_session_id,
});

export const now = () => new Date().toISOString() as IsoDateTime;
export const newItemId = () => NodeCrypto.randomUUID() as ThreadItemId;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orDie = Effect.orDie;

  const listThreads = sql<ThreadRow>`SELECT * FROM threads ORDER BY updated_at DESC`.pipe(
    Effect.map((rows) => rows.map((row) => toThread(row).thread)),
    orDie,
  );

  const getThread = (id: ThreadId) =>
    sql<ThreadRow>`SELECT * FROM threads WHERE id = ${id}`.pipe(
      Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), toThread)),
      orDie,
    );

  const insertThread = (input: {
    readonly provider: AssistantThread["provider"];
    readonly mode: AssistantThread["mode"];
    readonly title: string;
    readonly contextMessageId: MessageId | null;
    readonly ruleId?: MailRuleId;
  }) =>
    Effect.gen(function* () {
      const id = NodeCrypto.randomUUID() as ThreadId;
      const at = now();
      yield* sql`INSERT INTO threads ${sql.insert({
        id,
        provider: input.provider,
        mode: input.mode,
        title: input.title,
        context_message_id: input.contextMessageId,
        rule_id: input.ruleId ?? null,
        status_json: JSON.stringify({ _tag: "idle" }),
        provider_session_id: null,
        created_at: at,
        updated_at: at,
      })}`;
      const thread: AssistantThread = {
        id,
        provider: input.provider,
        mode: input.mode,
        title: input.title,
        contextMessageId: input.contextMessageId,
        ruleId: input.ruleId ?? null,
        status: { _tag: "idle" },
        usage: publicUsage(emptyUsage),
        queued: [],
        createdAt: at,
        updatedAt: at,
      };
      return thread;
    }).pipe(orDie);

  const setStatus = (id: ThreadId, status: ThreadStatus) =>
    sql`UPDATE threads SET status_json = ${JSON.stringify(status)}, updated_at = ${now()} WHERE id = ${id}`.pipe(
      Effect.asVoid,
      orDie,
    );

  const setProviderSession = (id: ThreadId, sessionId: string) =>
    sql`UPDATE threads SET provider_session_id = ${sessionId} WHERE id = ${id}`.pipe(
      Effect.asVoid,
      orDie,
    );

  const clearProviderSession = (id: ThreadId) =>
    sql`UPDATE threads SET provider_session_id = NULL WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const findRuleThread = (ruleId: MailRuleId) =>
    sql<ThreadRow>`SELECT * FROM threads WHERE rule_id = ${ruleId} ORDER BY created_at LIMIT 1`.pipe(
      Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), toThread)),
      orDie,
    );

  const ruleThreads = sql<ThreadRow>`SELECT * FROM threads WHERE rule_id IS NOT NULL`.pipe(
    Effect.map((rows) => rows.map(toThread)),
    orDie,
  );

  const setRule = (id: ThreadId, ruleId: MailRuleId | null, title?: string) =>
    (title === undefined
      ? sql`UPDATE threads SET rule_id = ${ruleId} WHERE id = ${id}`
      : sql`UPDATE threads SET rule_id = ${ruleId}, title = ${title} WHERE id = ${id}`
    ).pipe(Effect.asVoid, orDie);

  const setProvider = (id: ThreadId, provider: AgentProviderKind) =>
    sql`UPDATE threads SET provider = ${provider}, provider_session_id = NULL, updated_at = ${now()} WHERE id = ${id}`.pipe(
      Effect.asVoid,
      orDie,
    );

  const getUsageState = (id: ThreadId) =>
    sql<{ readonly usage_json: string }>`SELECT usage_json FROM threads WHERE id = ${id}`.pipe(
      Effect.map((rows) => parseUsageState(rows[0]?.usage_json ?? "{}")),
      orDie,
    );

  const setUsageState = (id: ThreadId, state: UsageState) =>
    sql`UPDATE threads SET usage_json = ${JSON.stringify(state)} WHERE id = ${id}`.pipe(
      Effect.asVoid,
      orDie,
    );

  const queueLock = Semaphore.makeUnsafe(1);

  const readQueue = (id: ThreadId) =>
    sql<{ readonly queue_json: string }>`SELECT queue_json FROM threads WHERE id = ${id}`.pipe(
      Effect.map((rows) => parseQueue(rows[0]?.queue_json ?? "[]")),
    );

  const writeQueue = (id: ThreadId, queue: ReadonlyArray<QueuedMessage>) =>
    sql`UPDATE threads SET queue_json = ${JSON.stringify(queue)} WHERE id = ${id}`.pipe(
      Effect.asVoid,
    );

  const updateQueue = <A>(
    id: ThreadId,
    update: (queue: ReadonlyArray<QueuedMessage>) => readonly [A, ReadonlyArray<QueuedMessage>],
  ) =>
    queueLock
      .withPermits(1)(
        Effect.gen(function* () {
          const [result, next] = update(yield* readQueue(id));
          yield* writeQueue(id, next);
          return result;
        }),
      )
      .pipe(orDie);

  const queuedMessage = (text: string, run?: RuleRun, jobId?: string): QueuedMessage => ({
    id: newItemId(),
    ...(jobId === undefined ? {} : { jobId }),
    text,
    ...(run === undefined ? {} : { run }),
    createdAt: now(),
  });

  const queuedJob = (queue: ReadonlyArray<QueuedMessage>, jobId: string | undefined) =>
    jobId === undefined ? undefined : queue.find((message) => message.jobId === jobId);

  const enqueue = (id: ThreadId, text: string, run?: RuleRun, jobId?: string) =>
    updateQueue(id, (queue) => {
      const existing = queuedJob(queue, jobId);
      if (existing !== undefined) return [existing, queue] as const;
      const message = queuedMessage(text, run, jobId);
      return [message, [...queue, message]] as const;
    });

  const enqueueFirst = (id: ThreadId, text: string, run?: RuleRun, jobId?: string) =>
    updateQueue(id, (queue) => {
      const existing = queuedJob(queue, jobId);
      if (existing !== undefined) return [existing, queue] as const;
      const message = queuedMessage(text, run, jobId);
      return [message, [message, ...queue]] as const;
    });

  const enqueueJob = (id: ThreadId, message: QueuedMessage & { readonly jobId: string }) =>
    Effect.gen(function* () {
      const queue = yield* readQueue(id);
      if (queuedJob(queue, message.jobId) !== undefined) return false;
      yield* writeQueue(id, [...queue, message]);
      return true;
    }).pipe(orDie);

  const takeQueued = (id: ThreadId, queuedId: ThreadItemId, item: ThreadItem) =>
    queueLock
      .withPermits(1)(
        sql.withTransaction(
          Effect.gen(function* () {
            const queue = yield* readQueue(id);
            if (!queue.some((message) => message.id === queuedId)) return false;
            yield* writeQueue(
              id,
              queue.filter((message) => message.id !== queuedId),
            );
            yield* putItem(id, item);
            yield* setStatus(id, { _tag: "running" });
            return true;
          }),
        ),
      )
      .pipe(orDie);

  const peekQueued = (id: ThreadId) =>
    readQueue(id).pipe(
      Effect.map((queue) => Option.fromNullishOr(queue[0])),
      orDie,
    );

  const listQueued = (id: ThreadId) => readQueue(id).pipe(orDie);

  const unqueue = (id: ThreadId, queuedId: ThreadItemId) =>
    updateQueue(id, (queue) => {
      const found = queue.find((message) => message.id === queuedId);
      return [
        Option.fromNullishOr(found),
        queue.filter((message) => message.id !== queuedId),
      ] as const;
    });

  const deleteThread = (id: ThreadId) =>
    sql`DELETE FROM threads WHERE id = ${id}`.pipe(Effect.asVoid, orDie);

  const listItems = (threadId: ThreadId) =>
    sql<{ readonly item_json: string }>`
      SELECT item_json FROM thread_items WHERE thread_id = ${threadId} ORDER BY seq
    `.pipe(
      Effect.map((rows) => rows.map((row) => decodeItem(row.item_json))),
      orDie,
    );

  const putItem = (threadId: ThreadId, item: ThreadItem) =>
    sql`
      INSERT INTO thread_items (id, thread_id, seq, item_json)
      VALUES (
        ${item.id},
        ${threadId},
        (SELECT coalesce(max(seq), 0) + 1 FROM thread_items WHERE thread_id = ${threadId}),
        ${JSON.stringify(item)}
      )
      ON CONFLICT (id) DO UPDATE SET item_json = excluded.item_json
    `.pipe(
      Effect.andThen(sql`UPDATE threads SET updated_at = ${now()} WHERE id = ${threadId}`),
      Effect.asVoid,
      orDie,
    );

  const getItem = (itemId: ThreadItemId) =>
    sql<{
      readonly item_json: string;
    }>`SELECT item_json FROM thread_items WHERE id = ${itemId}`.pipe(
      Effect.map((rows) =>
        Option.map(Option.fromNullishOr(rows[0]), (row) => decodeItem(row.item_json)),
      ),
      orDie,
    );

  const recoverInterrupted = Effect.gen(function* () {
    const rows = yield* sql<ThreadRow>`SELECT * FROM threads`;
    const interrupted: Array<ThreadId> = [];
    for (const row of rows) {
      const status = decodeStatus(row.status_json);
      if (status._tag !== "idle" && status._tag !== "error") {
        yield* setStatus(row.id as ThreadId, { _tag: "idle" });
        interrupted.push(row.id as ThreadId);
      }
    }
    const items = yield* sql<{
      readonly id: string;
      readonly thread_id: string;
      readonly item_json: string;
    }>`
      SELECT id, thread_id, item_json FROM thread_items
    `;
    for (const row of items) {
      const item = decodeItem(row.item_json);
      if (item._tag === "AssistantMessage" && item.streaming) {
        yield* putItem(row.thread_id as ThreadId, { ...item, streaming: false });
      } else if (item._tag === "Approval" && item.status === "pending") {
        yield* putItem(row.thread_id as ThreadId, { ...item, status: "declined" });
      } else if (item._tag === "Question" && item.status === "pending") {
        yield* putItem(row.thread_id as ThreadId, { ...item, status: "skipped" });
      } else if (item._tag === "ToolCall" && item.status === "running") {
        yield* putItem(row.thread_id as ThreadId, { ...item, status: "failed" });
      }
    }
    return interrupted;
  }).pipe(orDie);

  return {
    listThreads,
    getThread,
    insertThread,
    setStatus,
    setProviderSession,
    clearProviderSession,
    setProvider,
    findRuleThread,
    ruleThreads,
    setRule,
    getUsageState,
    setUsageState,
    queueLock,
    enqueue,
    enqueueFirst,
    enqueueJob,
    takeQueued,
    peekQueued,
    listQueued,
    unqueue,
    deleteThread,
    listItems,
    putItem,
    getItem,
    recoverInterrupted,
  };
});

export class AgentStore extends Context.Service<AgentStore, Effect.Success<typeof make>>()(
  "kinglet/agents/AgentStore",
) {
  static readonly layer = Layer.effect(AgentStore, make);
}
