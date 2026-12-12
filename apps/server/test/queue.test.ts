import { it } from "@effect/vitest";
import type { AssistantThread, ThreadId } from "@kinglet/contracts";
import { Effect, Queue, Stream } from "effect";
import { describe, expect } from "vitest";
import type { RuntimeEvent } from "../src/agents/AgentProvider.ts";
import { FakeAgent } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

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
