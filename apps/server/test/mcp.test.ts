import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import type { RuntimeMode, ThreadId } from "@nai/contracts";
import { Context, Effect, Fiber, Layer, type Scope, Stream } from "effect";
import { McpClient, McpProtocol } from "effect/ai";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { describe, expect } from "vitest";
import { AgentMcp } from "../src/agents/AgentMcp.ts";
import type { McpEndpoint, RuntimeEvent, TurnInput } from "../src/agents/AgentProvider.ts";
import { McpRoute } from "../src/agents/mcp/McpRoute.ts";
import { FakeAgent } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { buildTestApp } from "./support/testApp.ts";

const holdTurn = (turns: Array<TurnInput>) => (turnInput: TurnInput) => {
  turns.push(turnInput);
  return Stream.concat(
    Stream.make<[RuntimeEvent]>({ _tag: "SessionStarted", sessionId: "s1" }),
    Stream.never,
  );
};

interface Harness {
  readonly client: Client;
  readonly fake: FakeMailServer;
  readonly start: (
    mode: RuntimeMode,
  ) => Effect.Effect<{ threadId: ThreadId; endpoint: McpEndpoint }>;
}

const withMcp = <A, E>(body: (harness: Harness) => Effect.Effect<A, E, Scope.Scope>) => {
  const fake = new FakeMailServer();
  fake.deliver("INBOX", "Invoice 42");
  fake.deliver("INBOX", "Lunch on Thursday?");
  const turns: Array<TurnInput> = [];
  const agent = new FakeAgent("claude", holdTurn(turns));
  const app = buildTestApp({ fake, agents: [agent.adapter] }, AgentMcp.layer);
  const server = HttpRouter.serve(McpRoute).pipe(
    Layer.provideMerge(app),
    Layer.provideMerge(NodeHttpServer.layerTest),
  );
  return Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client["accounts.addImap"](input);
    const scope = yield* inboxScope(client);
    yield* eventually(
      client["messages.list"]({ scope, limit: 10 }).pipe(
        Effect.map((result) => (result.messages.length === 2 ? true : undefined)),
      ),
    );
    const start = (mode: RuntimeMode) =>
      Effect.gen(function* () {
        const before = turns.length;
        const thread = yield* client["threads.create"]({
          provider: "claude",
          mode,
          contextMessageId: null,
          text: "Tidy my inbox",
        });
        const endpoint = yield* eventually(
          Effect.sync(() => (turns.length > before ? (turns.at(-1)?.mcp ?? undefined) : undefined)),
        );
        return { threadId: thread.id, endpoint };
      }).pipe(Effect.orDie);
    return yield* body({ client, fake, start });
  }).pipe(Effect.scoped, Effect.provide(server));
};

const connect = (endpoint: Pick<McpEndpoint, "url" | "headers">) =>
  Layer.build(
    McpClient.layerHttp({
      name: "nai-test",
      version: "1.0.0",
      url: endpoint.url,
      protocol: McpProtocol.v2025_06_18,
      headers: endpoint.headers,
    }).pipe(Layer.provide(FetchHttpClient.layer)),
  ).pipe(Effect.map(Context.get(McpClient.McpClient)));

const call = (client: McpClient.McpClient, name: string, args: Record<string, unknown> = {}) =>
  Effect.gen(function* () {
    const tools = yield* client.listTools();
    const tool = tools.find((candidate) => candidate.name === name);
    if (tool === undefined) return yield* Effect.die(`no tool ${name}`);
    const result = yield* client.callTool({ tool, arguments: args });
    const text = result.content.map((part) => ("text" in part ? part.text : "")).join("");
    return {
      isError: result.isError === true,
      text,
      data: (result.structuredContent ?? {}) as Record<string, unknown>,
    };
  });

const messageIdOf = (client: McpClient.McpClient, subject: string) =>
  call(client, "search_messages", { query: subject }).pipe(
    Effect.map((result) => {
      const messages = result.data["messages"] as ReadonlyArray<{ id: string; subject: string }>;
      const found = messages.find((message) => message.subject === subject);
      if (found === undefined) throw new Error(`no message ${subject}`);
      return found.id;
    }),
  );

const pendingApproval = (client: Client, threadId: ThreadId) =>
  eventually(
    client["threads.get"]({ threadId }).pipe(
      Effect.map((detail) =>
        detail.items.find((item) => item._tag === "Approval" && item.status === "pending"),
      ),
      Effect.orDie,
    ),
  );

describe("mail MCP tools", () => {
  it.live("lets a running turn search and read without marking mail read", () =>
    withMcp(({ client, start }) =>
      Effect.gen(function* () {
        const { endpoint } = yield* start("approval-required");
        expect(endpoint.name).toBe("nai");
        const mcp = yield* connect(endpoint);
        const names = (yield* mcp.listTools()).map((tool) => tool.name);
        expect(names).toEqual(
          expect.arrayContaining([
            "list_accounts",
            "list_folders",
            "search_messages",
            "read_message",
            "mark_messages",
            "move_messages",
            "delete_messages",
            "send_email",
          ]),
        );
        const accounts = yield* call(mcp, "list_accounts");
        expect(accounts.text).toContain("jane@example.com");
        const search = yield* call(mcp, "search_messages", { query: "invoice" });
        const found = search.data["messages"] as ReadonlyArray<{ subject: string }>;
        expect(found.map((message) => message.subject)).toEqual(["Invoice 42"]);
        const id = yield* messageIdOf(mcp, "Invoice 42");
        const read = yield* call(mcp, "read_message", { messageId: id });
        expect(read.isError).toBe(false);
        expect(read.data["text"]).toContain("Body of Invoice 42");
        expect(read.data["unread"]).toBe(true);
        const scope = yield* inboxScope(client);
        const listed = yield* client["messages.list"]({ scope, limit: 10 });
        expect(listed.messages.find((m) => m.id === id)?.flags.seen).toBe(false);
      }),
    ),
  );

  it.live("rejects calls without a valid token and after the turn ends", () =>
    withMcp(({ client, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const anonymous = yield* connect({ url: endpoint.url, headers: {} });
        const denied = yield* call(anonymous, "list_accounts").pipe(Effect.flip);
        expect(String(denied)).toContain("expired agent token");
        const mcp = yield* connect(endpoint);
        expect((yield* call(mcp, "list_accounts")).isError).toBe(false);
        yield* client["threads.interrupt"]({ threadId });
        yield* eventually(
          client["threads.get"]({ threadId }).pipe(
            Effect.map((detail) => (detail.thread.status._tag === "idle" ? true : undefined)),
            Effect.orDie,
          ),
        );
        const revoked = yield* call(mcp, "list_accounts").pipe(Effect.flip);
        expect(String(revoked)).toContain("expired agent token");
      }),
    ),
  );

  it.live("asks the user before moving mail and honours a decline", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        const id = yield* messageIdOf(mcp, "Invoice 42");

        const moving = yield* Effect.forkChild(
          call(mcp, "move_messages", { messageIds: [id], destination: "archive" }),
        );
        const approval = yield* pendingApproval(client, threadId);
        expect(approval._tag === "Approval" && approval.toolName).toBe("move_messages");
        expect(approval._tag === "Approval" && approval.detail).toContain('"Invoice 42"');
        expect(fake.folders.get("Archive")?.messages).toHaveLength(0);
        yield* client["threads.respond"]({
          threadId,
          approvalId: approval.id,
          decision: "approve",
        });
        const moved = yield* Fiber.join(moving);
        expect(moved.isError).toBe(false);
        expect(moved.data["moved"]).toBe(1);
        expect(fake.folders.get("Archive")?.messages.map((m) => m.header.subject)).toEqual([
          "Invoice 42",
        ]);

        const lunch = yield* messageIdOf(mcp, "Lunch on Thursday?");
        const deleting = yield* Effect.forkChild(
          call(mcp, "delete_messages", { messageIds: [lunch] }),
        );
        const second = yield* pendingApproval(client, threadId);
        yield* client["threads.respond"]({ threadId, approvalId: second.id, decision: "decline" });
        const declined = yield* Fiber.join(deleting);
        expect(declined.isError).toBe(true);
        expect(declined.text).toContain("declined");
        expect(fake.folders.get("INBOX")?.messages.map((m) => m.header.subject)).toEqual([
          "Lunch on Thursday?",
        ]);
        const detail = yield* client["threads.get"]({ threadId });
        expect(detail.thread.status._tag).toBe("running");
      }),
    ),
  );

  it.live("sends mail without asking in full-access threads", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("full-access");
        const mcp = yield* connect(endpoint);
        const sent = yield* call(mcp, "send_email", {
          to: "Bob <bob@example.com>",
          subject: "Hello",
          text: "Hi Bob",
        });
        expect(sent.isError).toBe(false);
        expect(fake.sent).toHaveLength(1);
        expect(fake.sent[0]?.envelope.to).toEqual(["bob@example.com"]);
        const invalid = yield* call(mcp, "send_email", {
          to: "not an address",
          subject: "x",
          text: "y",
        });
        expect(invalid.isError).toBe(true);
        expect(invalid.text).toContain("Invalid address");
        const detail = yield* client["threads.get"]({ threadId });
        expect(detail.items.some((item) => item._tag === "Approval")).toBe(false);
      }),
    ),
  );
});
