import { it } from "@effect/vitest";
import type {
  AssistantThread,
  IsoDateTime,
  MailRuleId,
  MessageId,
  QueuedMessage,
  ThreadId,
  ThreadItemId,
} from "@kinglet/contracts";
import { Deferred, Effect, Fiber, Layer, Queue, type Scope, Stream } from "effect";
import { SqlClient } from "effect/sql";
import * as NodePath from "node:path";
import { describe, expect } from "vitest";
import type { RuntimeEvent } from "../src/agents/AgentProvider.ts";
import { AgentStore } from "../src/agents/AgentStore.ts";
import { AgentThreads, type EndedRun } from "../src/agents/AgentThreads.ts";
import { makeSqlLayer } from "../src/persistence/Sql.ts";
import { FakeAgent } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, makeClient, type Client } from "./support/mailClient.ts";
import { makeTempHome, makeTestApp } from "./support/testApp.ts";

const gated = (release: Queue.Queue<void>) => (_input: unknown, turn: number) =>
  Stream.concat(
    Stream.make<[RuntimeEvent]>({ _tag: "SessionStarted", sessionId: "s1" }),
    Stream.fromEffect(Queue.take(release)).pipe(
      Stream.flatMap(() =>
        Stream.fromIterable<RuntimeEvent>([
          { _tag: "MessageCompleted", messageId: `m${turn}`, text: `Reply ${turn}` },
          { _tag: "TurnCompleted", usage: null },
        ]),
      ),
    ),
  );

const thread = (client: Client, threadId: ThreadId) =>
  client["threads.list"]().pipe(
    Effect.map((list) => list.find((entry) => entry.id === threadId)),
    Effect.orDie,
  );

const waitFor = (client: Client, threadId: ThreadId, check: (thread: AssistantThread) => boolean) =>
  eventually(
    thread(client, threadId).pipe(
      Effect.map((entry) => (entry !== undefined && check(entry) ? entry : undefined)),
    ),
  );

const queuedTexts = (entry: AssistantThread) => entry.queued.map((message) => message.text);

const conversation = (client: Client, threadId: ThreadId) =>
  client["threads.get"]({ threadId }).pipe(
    Effect.map((detail) =>
      detail.items.flatMap((item) =>
        item._tag === "UserMessage" || item._tag === "AssistantMessage" ? [item.text] : [],
      ),
    ),
    Effect.orDie,
  );

const withQueue = <A, E>(
  body: (input: {
    readonly client: Client;
    readonly agent: FakeAgent;
    readonly release: Effect.Effect<void>;
    readonly threadId: ThreadId;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const queue = yield* Queue.unbounded<void>();
    const agent = new FakeAgent("claude", gated(queue));
    return yield* Effect.gen(function* () {
      const client = yield* makeClient;
      const created = yield* client["threads.create"]({
        provider: "claude",
        mode: "approval-required",
        contextMessageId: null,
        text: "First",
      });
      yield* eventually(Effect.sync(() => (agent.turns.length === 1 ? true : undefined)));
      return yield* body({
        client,
        agent,
        release: Queue.offer(queue, undefined).pipe(Effect.asVoid),
        threadId: created.id,
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(makeTestApp({ fake: new FakeMailServer(), agents: [agent.adapter] })),
    );
  });

describe("message queue", () => {
  it.live("queues messages while answering and sends them in order", () =>
    withQueue(({ client, agent, release, threadId }) =>
      Effect.gen(function* () {
        yield* client["threads.send"]({ threadId, text: "Second" });
        yield* client["threads.send"]({ threadId, text: "Third" });
        const queued = yield* waitFor(client, threadId, (entry) => entry.queued.length === 2);
        expect(queuedTexts(queued)).toEqual(["Second", "Third"]);
        expect(queued.status._tag).toBe("running");
        expect(agent.turns).toHaveLength(1);

        yield* release;
        yield* eventually(Effect.sync(() => (agent.turns.length === 2 ? true : undefined)));
        expect(agent.turns[1]?.text).toBe("Second");
        expect(queuedTexts(yield* waitFor(client, threadId, (e) => e.queued.length === 1))).toEqual(
          ["Third"],
        );

        yield* release;
        yield* eventually(Effect.sync(() => (agent.turns.length === 3 ? true : undefined)));
        expect(agent.turns[2]?.text).toBe("Third");
        yield* release;
        const done = yield* waitFor(client, threadId, (entry) => entry.status._tag === "idle");
        expect(done.queued).toEqual([]);
        expect(yield* conversation(client, threadId)).toEqual([
          "First",
          "Reply 1",
          "Second",
          "Reply 2",
          "Third",
          "Reply 3",
        ]);
      }),
    ),
  );

  it.live("pauses the queue when stopped and sends a queued message on request", () =>
    withQueue(({ client, agent, release, threadId }) =>
      Effect.gen(function* () {
        yield* client["threads.send"]({ threadId, text: "Drop me" });
        yield* client["threads.send"]({ threadId, text: "Later" });
        const queued = yield* waitFor(client, threadId, (entry) => entry.queued.length === 2);
        const [drop, later] = queued.queued;
        yield* client["threads.unqueue"]({ threadId, queuedId: drop!.id });
        const busy = yield* client["threads.sendQueued"]({ threadId, queuedId: later!.id }).pipe(
          Effect.flip,
        );
        expect(busy.reason).toBe("busy");

        yield* client["threads.interrupt"]({ threadId });
        const stopped = yield* waitFor(client, threadId, (entry) => entry.status._tag === "idle");
        expect(queuedTexts(stopped)).toEqual(["Later"]);
        expect(agent.turns).toHaveLength(1);

        yield* client["threads.sendQueued"]({ threadId, queuedId: later!.id });
        yield* eventually(Effect.sync(() => (agent.turns.length === 2 ? true : undefined)));
        expect(agent.turns[1]?.text).toBe("Later");
        yield* release;
        const done = yield* waitFor(client, threadId, (entry) => entry.status._tag === "idle");
        expect(done.queued).toEqual([]);
        const missing = yield* client["threads.unqueue"]({ threadId, queuedId: drop!.id }).pipe(
          Effect.flip,
        );
        expect(missing.reason).toBe("notFound");
      }),
    ),
  );
});

const ruleId = "rule-newsletters" as MailRuleId;

const job = (jobId: string, n = 1): QueuedMessage & { readonly jobId: string } => ({
  id: `queued-${jobId}-${n}` as ThreadItemId,
  jobId,
  text: 'Run on new mail "This week in news"',
  run: { ruleId, scope: { messageIds: ["message-1" as MessageId] } },
  createdAt: "2026-12-19T09:00:00.000Z" as IsoDateTime,
});

const ruleThread = Effect.gen(function* () {
  const store = yield* AgentStore;
  return yield* store.insertThread({
    provider: "claude",
    mode: "approval-required",
    title: "Newsletters",
    contextMessageId: null,
    ruleId,
  });
});

const withStore = <A, E>(
  body: Effect.Effect<A, E, AgentStore | SqlClient.SqlClient | Scope.Scope>,
) =>
  body.pipe(
    Effect.scoped,
    Effect.provide(
      AgentStore.layer.pipe(
        Layer.provideMerge(makeSqlLayer(NodePath.join(makeTempHome(), "kinglet.sqlite"))),
      ),
    ),
  );

describe("jobs in the queue", () => {
  it.live("holds a job once, also when recovery queues it again first", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* AgentStore;
        const thread = yield* ruleThread;
        const first = job("job-1");
        expect(yield* store.enqueueJob(thread.id, first)).toBe(true);
        expect(yield* store.enqueueJob(thread.id, job("job-1", 2))).toBe(false);
        expect(yield* store.enqueue(thread.id, first.text, first.run, "job-1")).toEqual(first);
        expect(yield* store.enqueueFirst(thread.id, first.text, first.run, "job-1")).toEqual(first);
        const second = yield* store.enqueueFirst(thread.id, first.text, first.run, "job-2");
        yield* store.enqueue(thread.id, "Later");
        yield* store.enqueue(thread.id, "Later");
        const queue = yield* store.listQueued(thread.id);
        expect(queue.map((message) => message.jobId ?? null)).toEqual([
          "job-2",
          "job-1",
          null,
          null,
        ]);
        expect(queue[0]).toEqual(second);
      }),
    ),
  );

  it.live("loses no entry when an update waits for a transaction that holds the queue lock", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* AgentStore;
        const sql = yield* SqlClient.SqlClient;
        const thread = yield* ruleThread;
        const entered = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();
        const committing = yield* store.queueLock
          .withPermits(1)(
            sql.withTransaction(
              Effect.gen(function* () {
                yield* store.enqueueJob(thread.id, job("job-1"));
                yield* Deferred.succeed(entered, undefined);
                yield* Deferred.await(finish);
              }),
            ),
          )
          .pipe(Effect.forkChild);
        yield* Deferred.await(entered);
        let done = false;
        const waiting = yield* store.enqueue(thread.id, "Later").pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              done = true;
            }),
          ),
          Effect.forkChild,
        );
        yield* Effect.sleep("100 millis");
        expect(done).toBe(false);
        yield* Deferred.succeed(finish, undefined);
        yield* Fiber.join(committing);
        yield* Fiber.join(waiting);
        const queue = yield* store.listQueued(thread.id);
        expect(queue.map((message) => message.jobId ?? message.text)).toEqual(["job-1", "Later"]);
      }),
    ),
  );

  it.live("records a run on new mail removed from the queue as cancelled", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const store = yield* AgentStore;
      const threads = yield* AgentThreads;
      const ended: Array<EndedRun> = [];
      yield* threads.runEnded.pipe(
        Stream.runForEach((run) => Effect.sync(() => ended.push(run))),
        Effect.forkScoped,
      );
      yield* Effect.sleep("50 millis");
      const thread = yield* ruleThread;
      const waiting = job("job-1");
      yield* store.enqueueJob(thread.id, waiting);
      yield* client["threads.unqueue"]({ threadId: thread.id, queuedId: waiting.id });
      const detail = yield* client["threads.get"]({ threadId: thread.id });
      expect(detail.thread.queued).toEqual([]);
      expect(detail.items).toMatchObject([
        {
          _tag: "Notice",
          text: '"Run on new mail "This week in news"" was removed from the queue.',
          jobId: "job-1",
          outcome: "cancelled",
        },
      ]);
      yield* eventually(Effect.sync(() => (ended.length > 0 ? true : undefined)));
      expect(ended).toEqual([{ jobId: "job-1", threadId: thread.id, outcome: "cancelled" }]);
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake: new FakeMailServer() }))),
  );
});
