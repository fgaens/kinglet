import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import type { AccessLevel, MessageId, RuntimeMode, ThreadId } from "@kinglet/contracts";
import { Effect, Fiber, Layer, type Scope, Stream } from "effect";
import { HttpRouter } from "effect/http";
import { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { AgentMcp } from "../src/agents/AgentMcp.ts";
import type { McpEndpoint, RuntimeEvent, TurnInput } from "../src/agents/AgentProvider.ts";
import { McpRoute } from "../src/agents/mcp/McpRoute.ts";
import { UnsubscribeTransport } from "../src/mail/UnsubscribeTransport.ts";
import { FakeAgent } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { call, connect, messageIdOf } from "./support/mcpClient.ts";
import { buildTestApp } from "./support/testApp.ts";

const ONE_CLICK = "List-Unsubscribe-Post: List-Unsubscribe=One-Click";
const news = { name: "Weekly News", address: "news@example.org" };
const shop = { name: "Shop", address: "offers@example.org" };

const holdTurn = (turns: Array<TurnInput>) => (turnInput: TurnInput) => {
  turns.push(turnInput);
  return Stream.concat(
    Stream.make<[RuntimeEvent]>({ _tag: "SessionStarted", sessionId: "s1" }),
    Stream.never,
  );
};

type Mcp = Effect.Success<ReturnType<typeof connect>>;

interface Harness {
  readonly client: Client;
  readonly fake: FakeMailServer;
  readonly posts: ReadonlyArray<string>;
  readonly start: (
    mode: RuntimeMode,
  ) => Effect.Effect<{ readonly threadId: ThreadId; readonly mcp: Mcp }, never, Scope.Scope>;
  readonly token: (level: AccessLevel) => Effect.Effect<Mcp, never, Scope.Scope>;
}

const withTool = <A, E>(
  body: (harness: Harness) => Effect.Effect<A, E, Scope.Scope | SqlClient.SqlClient>,
) => {
  const fake = new FakeMailServer();
  fake.deliver("INBOX", "Weekly digest", {
    from: news,
    headers: ["List-Unsubscribe: <https://news.example.org/u/42>", ONE_CLICK],
  });
  fake.deliver("INBOX", "Monthly digest", {
    from: news,
    headers: ["List-Unsubscribe: <https://news.example.org/u/43>", ONE_CLICK],
  });
  fake.deliver("INBOX", "Offers", {
    from: shop,
    headers: ["List-Unsubscribe: <mailto:leave@example.org?subject=stop>"],
  });
  fake.deliver("INBOX", "Catalogue", {
    from: { name: "Catalogue", address: "catalogue@example.net" },
    headers: ["List-Unsubscribe: <https://catalogue.example.net/leave>"],
  });
  fake.deliver("INBOX", "Lunch on Thursday?");
  fake.deliver("Archive", "Old digest", {
    from: { name: "Old News", address: "old@example.net" },
    headers: ["List-Unsubscribe: <https://old.example.net/u/7>", ONE_CLICK],
  });
  const posts: Array<string> = [];
  const transport = Layer.succeed(
    UnsubscribeTransport,
    UnsubscribeTransport.of({ post: (url) => Effect.sync(() => void posts.push(url)) }),
  );
  const turns: Array<TurnInput> = [];
  const agent = new FakeAgent("claude", holdTurn(turns));
  const app = buildTestApp(
    { fake, agents: [agent.adapter], unsubscribe: transport },
    AgentMcp.layer,
  );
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
        Effect.map((result) => (result.messages.length === 5 ? true : undefined)),
      ),
    );
    const url = (yield* client["agentAccess.list"]()).url ?? "";
    const start = (mode: RuntimeMode) =>
      Effect.gen(function* () {
        const before = turns.length;
        const thread = yield* client["threads.create"]({
          provider: "claude",
          mode,
          contextMessageId: null,
          text: "Clean up my newsletters",
        });
        const endpoint = yield* eventually(
          Effect.sync(() => (turns.length > before ? (turns.at(-1)?.mcp ?? undefined) : undefined)),
        );
        return { threadId: thread.id, mcp: yield* connect(endpoint satisfies McpEndpoint) };
      }).pipe(Effect.orDie);
    const token = (level: AccessLevel) =>
      Effect.gen(function* () {
        const created = yield* client["agentAccess.create"]({ name: `Agent ${level}`, level });
        return yield* connect({ url, headers: { Authorization: `Bearer ${created.token}` } });
      }).pipe(Effect.orDie);
    return yield* body({ client, fake, posts, start, token });
  }).pipe(Effect.scoped, Effect.provide(server));
};

const pendingApproval = (client: Client, threadId: ThreadId) =>
  eventually(
    client["threads.get"]({ threadId }).pipe(
      Effect.map((detail) =>
        detail.items.find((item) => item._tag === "Approval" && item.status === "pending"),
      ),
      Effect.orDie,
    ),
  );

const approvals = (client: Client, threadId: ThreadId) =>
  client["threads.get"]({ threadId }).pipe(
    Effect.map((detail) => detail.items.filter((item) => item._tag === "Approval")),
    Effect.orDie,
  );

describe("unsubscribe tool", () => {
  it.live("sends the one-click request after the user approves", () =>
    withTool(({ client, posts, start }) =>
      Effect.gen(function* () {
        const { threadId, mcp } = yield* start("approval-required");
        expect((yield* mcp.listTools()).map((tool) => tool.name)).toContain("unsubscribe");
        const id = yield* messageIdOf(mcp, "Weekly digest");
        const unsubscribing = yield* Effect.forkChild(call(mcp, "unsubscribe", { messageId: id }));
        const approval = yield* pendingApproval(client, threadId);
        expect(approval._tag === "Approval" && approval.toolName).toBe("unsubscribe");
        expect(approval._tag === "Approval" && approval.detail).toBe(
          "Unsubscribe from Weekly News <news@example.org>\nOne-click request to news.example.org",
        );
        expect(posts).toEqual([]);
        yield* client["threads.respond"]({
          threadId,
          approvalId: approval.id,
          decision: "approve",
        });
        const result = yield* Fiber.join(unsubscribing);
        expect(result.isError).toBe(false);
        expect(result.data["method"]).toBe("oneClick");
        expect(result.data["alreadyRequested"]).toBe(false);
        expect(posts).toEqual(["https://news.example.org/u/42"]);
        const detail = yield* client["messages.get"]({ messageId: id as MessageId });
        expect(detail.unsubscribe?.requestedAt).toBe(result.data["requestedAt"]);
      }),
    ),
  );

  it.live("names the account and the address of an unsubscribe email and honours a decline", () =>
    withTool(({ client, fake, start }) =>
      Effect.gen(function* () {
        const { threadId, mcp } = yield* start("approval-required");
        const id = yield* messageIdOf(mcp, "Offers");
        const unsubscribing = yield* Effect.forkChild(call(mcp, "unsubscribe", { messageId: id }));
        const approval = yield* pendingApproval(client, threadId);
        expect(approval._tag === "Approval" && approval.detail).toBe(
          "Unsubscribe from Shop <offers@example.org>\nSends an unsubscribe email from jane@example.com to leave@example.org",
        );
        yield* client["threads.respond"]({
          threadId,
          approvalId: approval.id,
          decision: "decline",
        });
        const declined = yield* Fiber.join(unsubscribing);
        expect(declined.isError).toBe(true);
        expect(declined.text).toContain("declined");
        expect(fake.sent).toHaveLength(0);
      }),
    ),
  );

  it.live("fetches a newsletter outside the inbox and keeps it unread", () =>
    withTool(({ client, fake, posts, start }) =>
      Effect.gen(function* () {
        const archive = (yield* client["mailboxes.list"]()).find((box) => box.role === "archive");
        if (archive === undefined) throw new Error("no archive");
        yield* client["mailboxes.open"]({ mailboxId: archive.id });
        const id = yield* eventually(
          client["messages.list"]({
            scope: { _tag: "mailbox", mailboxId: archive.id },
            limit: 10,
          }).pipe(Effect.map((result) => result.messages[0]?.id)),
        );
        const sql = yield* SqlClient.SqlClient;
        const bodies = sql<{
          readonly n: number;
        }>`SELECT count(*) AS n FROM message_bodies WHERE message_id = ${id}`.pipe(
          Effect.map((rows) => rows[0]?.n),
        );
        expect(yield* bodies).toBe(0);
        const { mcp } = yield* start("full-access");
        const result = yield* call(mcp, "unsubscribe", { messageId: id });
        expect(result.isError).toBe(false);
        expect(result.data["method"]).toBe("oneClick");
        expect(posts).toEqual(["https://old.example.net/u/7"]);
        expect(yield* bodies).toBe(1);
        expect(fake.seenFlagsSet).toEqual([]);
        const listed = yield* client["messages.list"]({
          scope: { _tag: "mailbox", mailboxId: archive.id },
          limit: 10,
        });
        expect(listed.messages[0]?.flags.seen).toBe(false);
      }),
    ),
  );

  it.live("returns an earlier request for the sender and sends nothing", () =>
    withTool(({ client, posts, start }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO unsubscribe_requests (address, method, requested_at)
          VALUES ('news@example.org', 'oneClick', '2026-12-14T09:00:00.000Z')`;
        const { threadId, mcp } = yield* start("approval-required");
        const id = yield* messageIdOf(mcp, "Monthly digest");
        const result = yield* call(mcp, "unsubscribe", { messageId: id });
        expect(result.isError).toBe(false);
        expect(result.data).toEqual({
          method: "oneClick",
          requestedAt: "2026-12-14T09:00:00.000Z",
          alreadyRequested: true,
        });
        expect(posts).toEqual([]);
        expect(yield* approvals(client, threadId)).toEqual([]);
      }),
    ),
  );

  it.live("fails without a target and points at the page of a link target", () =>
    withTool(({ client, posts, start }) =>
      Effect.gen(function* () {
        const { threadId, mcp } = yield* start("approval-required");
        const lunch = yield* call(mcp, "unsubscribe", {
          messageId: yield* messageIdOf(mcp, "Lunch on Thursday?"),
        });
        expect(lunch.isError).toBe(true);
        expect(lunch.text).toContain("no unsubscribe information");
        const catalogue = yield* call(mcp, "unsubscribe", {
          messageId: yield* messageIdOf(mcp, "Catalogue"),
        });
        expect(catalogue.isError).toBe(true);
        expect(catalogue.text).toContain("https://catalogue.example.net/leave");
        expect(posts).toEqual([]);
        expect(yield* approvals(client, threadId)).toEqual([]);
      }),
    ),
  );

  it.live("lets a cleanup token send a one-click request but never an email", () =>
    withTool(({ client, fake, posts, token }) =>
      Effect.gen(function* () {
        const mcp = yield* token("cleanup");
        const done = yield* call(mcp, "unsubscribe", {
          messageId: yield* messageIdOf(mcp, "Weekly digest"),
        });
        expect(done.isError).toBe(false);
        expect(done.data["method"]).toBe("oneClick");
        expect(posts).toEqual(["https://news.example.org/u/42"]);
        const email = yield* call(mcp, "unsubscribe", {
          messageId: yield* messageIdOf(mcp, "Offers"),
        });
        expect(email.isError).toBe(true);
        expect(email.text).toContain("This sender needs an unsubscribe email");
        expect(fake.sent).toHaveLength(0);
        expect(yield* client["threads.list"]()).toEqual([]);
      }),
    ),
  );

  it.live("refuses to unsubscribe below the Clean up level", () =>
    withTool(({ posts, token }) =>
      Effect.gen(function* () {
        for (const level of ["triage", "read"] as const) {
          const mcp = yield* token(level);
          const refused = yield* call(mcp, "unsubscribe", {
            messageId: yield* messageIdOf(mcp, "Weekly digest"),
          });
          expect(refused.isError, level).toBe(true);
          expect(refused.text, level).toContain("unsubscribing need the Clean up level");
          const noTarget = yield* call(mcp, "unsubscribe", {
            messageId: yield* messageIdOf(mcp, "Lunch on Thursday?"),
          });
          expect(noTarget.text, level).toContain("unsubscribing need the Clean up level");
        }
        expect(posts).toEqual([]);
      }),
    ),
  );
});
