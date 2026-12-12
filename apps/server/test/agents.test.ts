import { it } from "@effect/vitest";
import type { ThreadId } from "@nai/contracts";
import { Effect, Fiber, type Scope, Stream } from "effect";
import { describe, expect } from "vitest";
import { AgentProviderError, type RuntimeEvent } from "../src/agents/AgentProvider.ts";
import { FakeAgent, reply } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const withAgents = <A, E>(
  agents: ReadonlyArray<FakeAgent>,
  body: (client: Client) => Effect.Effect<A, E, Scope.Scope>,
  options: { readonly fake?: FakeMailServer; readonly home?: string } = {},
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* body(client);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      makeTestApp({
        fake: options.fake ?? new FakeMailServer(),
        agents: agents.map((agent) => agent.adapter),
        ...(options.home === undefined ? {} : { home: options.home }),
      }),
    ),
  );

const settled = (client: Client, threadId: ThreadId) =>
  eventually(
    client["threads.get"]({ threadId }).pipe(
      Effect.map((detail) => (detail.thread.status._tag === "running" ? undefined : detail)),
      Effect.orDie,
    ),
  );

const waitingApproval = (client: Client, threadId: ThreadId) =>
  eventually(
    client["threads.get"]({ threadId }).pipe(
      Effect.map((detail) =>
        detail.items.find((item) => item._tag === "Approval" && item.status === "pending"),
      ),
      Effect.orDie,
    ),
  );

describe("assistant threads", () => {
  it.live("reports provider availability", () => {
    const codex = new FakeAgent("codex", reply("s"));
    codex.installed = false;
    return withAgents([new FakeAgent("claude", reply("s")), codex], (client) =>
      Effect.gen(function* () {
        const statuses = yield* client["agents.providers"]();
        expect(statuses.map((s) => [s.kind, s.installed])).toEqual([
          ["claude", true],
          ["codex", false],
        ]);
        const error = yield* client["threads.create"]({
          provider: "codex",
          mode: "approval-required",
          contextMessageId: null,
          text: "Hi",
        }).pipe(Effect.flip);
        expect(error.reason).toBe("unavailable");
      }),
    );
  });

  it.live("streams a reply, stores it and resumes the session on follow-up", () => {
    const claude = new FakeAgent("claude", reply("session-1", "Hello ", "there"));
    return withAgents([claude], (client) =>
      Effect.gen(function* () {
        const deltas = yield* client["agent.events"]().pipe(
          Stream.filter((event) => event._tag === "TextDelta"),
          Stream.take(2),
          Stream.runCollect,
          Effect.forkScoped,
        );
        yield* Effect.sleep("20 millis");
        const thread = yield* client["threads.create"]({
          provider: "claude",
          mode: "approval-required",
          contextMessageId: null,
          text: "Say hello",
        });
        expect(thread.title).toBe("Say hello");
        const detail = yield* settled(client, thread.id);
        expect(detail.thread.status).toEqual({ _tag: "idle" });
        expect(detail.items.map((item) => item._tag)).toEqual(["UserMessage", "AssistantMessage"]);
        const answer = detail.items[1];
        expect(answer?._tag === "AssistantMessage" && answer.text).toBe("Hello there");
        const received = yield* Fiber.join(deltas);
        expect(received.map((event) => event.text)).toEqual(["Hello ", "there"]);
        expect(claude.turns[0]?.resumeSessionId).toBeNull();
        expect(claude.turns[0]?.cwd).toMatch(/agent-workspace$/);
        yield* client["threads.send"]({ threadId: thread.id, text: "Again" });
        yield* settled(client, thread.id);
        expect(claude.turns[1]?.resumeSessionId).toBe("session-1");
        expect(claude.turns[1]?.text).toBe("Again");
      }),
    );
  });

  it.live("puts the message into the first prompt of a thread about it", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Invoice 42");
    const claude = new FakeAgent("claude", reply("s", "Ok"));
    return withAgents(
      [claude],
      (client) =>
        Effect.gen(function* () {
          yield* client["accounts.addImap"](input);
          const scope = yield* inboxScope(client);
          const message = yield* eventually(
            client["messages.list"]({ scope, limit: 10 }).pipe(Effect.map((r) => r.messages[0])),
          );
          const thread = yield* client["threads.create"]({
            provider: "claude",
            mode: "approval-required",
            contextMessageId: message.id,
            text: "Summarise this",
          });
          yield* settled(client, thread.id);
          expect(thread.title).toBe("Invoice 42: Summarise this");
          expect(claude.turns[0]?.text).toContain("Subject: Invoice 42");
          expect(claude.turns[0]?.text).toMatch(/<\/email>\n\nSummarise this$/);
        }),
      { fake },
    );
  });

  it.live("waits for approval and passes the decision to the provider", () => {
    const decisions: Array<string> = [];
    const claude = new FakeAgent("claude", (turn) =>
      Stream.unwrap(
        turn.requestApproval({ toolName: "archive_message", detail: "Archive Invoice 42" }).pipe(
          Effect.map((decision) => {
            decisions.push(decision);
            return Stream.fromIterable<RuntimeEvent>([
              { _tag: "MessageCompleted", messageId: "m", text: `You chose ${decision}` },
            ]);
          }),
        ),
      ),
    );
    return withAgents([claude], (client) =>
      Effect.gen(function* () {
        const thread = yield* client["threads.create"]({
          provider: "claude",
          mode: "approval-required",
          contextMessageId: null,
          text: "Archive it",
        });
        const approval = yield* waitingApproval(client, thread.id);
        const listed = yield* client["threads.list"]();
        expect(listed[0]?.status).toEqual({ _tag: "awaitingApproval" });
        yield* client["threads.respond"]({
          threadId: thread.id,
          approvalId: approval.id,
          decision: "decline",
        });
        const detail = yield* settled(client, thread.id);
        expect(decisions).toEqual(["decline"]);
        const stored = detail.items.find((item) => item._tag === "Approval");
        expect(stored?._tag === "Approval" && stored.status).toBe("declined");
        const last = detail.items.at(-1);
        expect(last?._tag === "AssistantMessage" && last.text).toBe("You chose decline");
      }),
    );
  });

  it.live("interrupts a running turn and keeps the partial reply", () => {
    const claude = new FakeAgent("claude", () =>
      Stream.concat(
        Stream.fromIterable<RuntimeEvent>([{ _tag: "TextDelta", messageId: "m", text: "Partial" }]),
        Stream.never,
      ),
    );
    return withAgents([claude], (client) =>
      Effect.gen(function* () {
        const thread = yield* client["threads.create"]({
          provider: "claude",
          mode: "approval-required",
          contextMessageId: null,
          text: "Write a novel",
        });
        yield* eventually(
          client["threads.get"]({ threadId: thread.id }).pipe(
            Effect.map((detail) =>
              detail.items.find(
                (item) => item._tag === "AssistantMessage" && item.text === "Partial",
              ),
            ),
            Effect.orDie,
          ),
        );
        const busy = yield* client["threads.send"]({ threadId: thread.id, text: "More" }).pipe(
          Effect.flip,
        );
        expect(busy.reason).toBe("busy");
        yield* client["threads.interrupt"]({ threadId: thread.id });
        const detail = yield* settled(client, thread.id);
        expect(detail.thread.status).toEqual({ _tag: "idle" });
        const answer = detail.items.find((item) => item._tag === "AssistantMessage");
        expect(answer?._tag === "AssistantMessage" && [answer.text, answer.streaming]).toEqual([
          "Partial",
          false,
        ]);
        expect(detail.items.at(-1)).toMatchObject({ _tag: "Notice", text: "Stopped" });
      }),
    );
  });

  it.live("records provider failures as an error status", () => {
    const claude = new FakeAgent("claude", () =>
      Stream.fail(new AgentProviderError({ reason: "auth", message: "Claude is not signed in" })),
    );
    return withAgents([claude], (client) =>
      Effect.gen(function* () {
        const thread = yield* client["threads.create"]({
          provider: "claude",
          mode: "approval-required",
          contextMessageId: null,
          text: "Hi",
        });
        const detail = yield* settled(client, thread.id);
        expect(detail.thread.status).toEqual({ _tag: "error", message: "Claude is not signed in" });
        yield* client["threads.delete"]({ threadId: thread.id });
        expect(yield* client["threads.list"]()).toEqual([]);
      }),
    );
  });
});
