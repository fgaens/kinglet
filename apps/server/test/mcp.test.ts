import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import type { FollowUpId, IsoDateTime, MailboxId, RuntimeMode, ThreadId } from "@kinglet/contracts";
import { Effect, Fiber, Layer, Option, type Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { HttpRouter } from "effect/http";
import { describe, expect } from "vitest";
import { AgentMcp } from "../src/agents/AgentMcp.ts";
import type { McpEndpoint, RuntimeEvent, TurnInput } from "../src/agents/AgentProvider.ts";
import { withinSyncLimit } from "../src/agents/mcp/MailTools.ts";
import { McpRoute } from "../src/agents/mcp/McpRoute.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import { FakeAgent } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { call, connect, messageIdOf } from "./support/mcpClient.ts";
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

const withMcp = <A, E>(
  body: (harness: Harness) => Effect.Effect<A, E, Scope.Scope | MailStore>,
) => {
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
        expect(endpoint.name).toBe("kinglet");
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
            "list_pending_senders",
            "screen_sender",
            "list_senders",
            "set_sender_destination",
            "set_sender_notifications",
            "list_reply_later",
            "add_to_reply_later",
            "remove_from_reply_later",
            "ask_user",
          ]),
        );
        const accounts = yield* call(mcp, "list_accounts");
        expect(accounts.text).toContain("jane@example.com");
        const search = yield* call(mcp, "search_messages", { query: "invoice" });
        const found = search.data["messages"] as ReadonlyArray<{ subject: string }>;
        expect(found.map((message) => message.subject)).toEqual(["Invoice 42"]);
        for (const key of ["name", "address"]) {
          const none = yield* call(mcp, "search_messages", { query: key });
          expect(none.data["messages"]).toEqual([]);
        }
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

  it.live("finds copied recipients and accented capitals with search_messages", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        fake.deliver("INBOX", "CAFÉ MENU", {
          cc: [{ name: "Sam Roe", address: "sam@example.net" }],
        });
        fake.signal();
        const scope = yield* inboxScope(client);
        yield* eventually(
          client["messages.list"]({ scope, limit: 10 }).pipe(
            Effect.map((result) => (result.messages.length === 3 ? true : undefined)),
          ),
        );
        const { endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        for (const query of ["sam@example.net", "café"]) {
          const search = yield* call(mcp, "search_messages", { query });
          const found = search.data["messages"] as ReadonlyArray<{ subject: string }>;
          expect(found.map((message) => message.subject)).toEqual(["CAFÉ MENU"]);
        }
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

  it.live("lists pending senders and screens one after approval", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        const off = yield* call(mcp, "list_pending_senders");
        expect(off.isError).toBe(true);
        expect(off.text).toContain("Screener is off");

        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        fake.deliver("INBOX", "Grow your pipeline", {
          from: { name: "Acme Sales", address: "sales@example.org" },
        });
        fake.signal();
        const listed = yield* eventually(
          call(mcp, "list_pending_senders").pipe(
            Effect.map((result) => {
              const senders = result.data["senders"] as ReadonlyArray<{ address: string }>;
              return senders.length === 1 ? senders : undefined;
            }),
            Effect.orDie,
          ),
        );
        expect(listed[0]).toMatchObject({
          address: "sales@example.org",
          name: "Acme Sales",
          messageCount: 1,
          subjects: ["Grow your pipeline"],
          suggestion: null,
        });

        const blank = yield* call(mcp, "screen_sender", { address: "   ", decision: "deny" });
        expect(blank.isError).toBe(true);
        expect(blank.text).toContain("Give a sender address");

        const declining = yield* Effect.forkChild(
          call(mcp, "screen_sender", { address: "sales@example.org", decision: "deny" }),
        );
        const first = yield* pendingApproval(client, threadId);
        expect(first._tag === "Approval" && first.toolName).toBe("screen_sender");
        expect(first._tag === "Approval" && first.detail).toContain("Deny Acme Sales");
        yield* client["threads.respond"]({ threadId, approvalId: first.id, decision: "decline" });
        const declined = yield* Fiber.join(declining);
        expect(declined.isError).toBe(true);
        expect((yield* client["screener.senders"]({ decision: "pending" })).length).toBe(1);

        const denying = yield* Effect.forkChild(
          call(mcp, "screen_sender", { address: "Sales@Example.org", decision: "deny" }),
        );
        const second = yield* pendingApproval(client, threadId);
        yield* client["threads.respond"]({ threadId, approvalId: second.id, decision: "approve" });
        const denied = yield* Fiber.join(denying);
        expect(denied.isError).toBe(false);
        expect(denied.data).toEqual({ address: "sales@example.org", decision: "denied" });
        const screenedOut = yield* client["screener.senders"]({ decision: "denied" });
        expect(screenedOut.map((sender) => sender.address)).toEqual(["sales@example.org"]);
      }),
    ),
  );

  it.live("adds to and removes from Reply later only after approval", () =>
    withMcp(({ client, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        const id = yield* messageIdOf(mcp, "Lunch on Thursday?");

        const declining = yield* Effect.forkChild(
          call(mcp, "add_to_reply_later", { messageId: id }),
        );
        const first = yield* pendingApproval(client, threadId);
        expect(first._tag === "Approval" && first.toolName).toBe("add_to_reply_later");
        expect(first._tag === "Approval" && first.detail).toContain("Lunch on Thursday?");
        yield* client["threads.respond"]({ threadId, approvalId: first.id, decision: "decline" });
        const declined = yield* Fiber.join(declining);
        expect(declined.isError).toBe(true);
        expect(declined.text).toContain("declined");
        expect(yield* client["replyLater.list"]()).toEqual([]);

        const adding = yield* Effect.forkChild(call(mcp, "add_to_reply_later", { messageId: id }));
        const second = yield* pendingApproval(client, threadId);
        yield* client["threads.respond"]({ threadId, approvalId: second.id, decision: "approve" });
        yield* Fiber.join(adding);
        const [entry] = yield* client["replyLater.list"]();
        expect(entry?.subject).toBe("Lunch on Thursday?");

        const listed = yield* call(mcp, "list_reply_later");
        expect(listed.isError).toBe(false);
        expect(listed.data["entries"]).toMatchObject([
          { id: entry!.id, subject: "Lunch on Thursday?", messageId: id, draft: null },
        ]);

        const removing = yield* Effect.forkChild(
          call(mcp, "remove_from_reply_later", { id: entry!.id }),
        );
        const third = yield* pendingApproval(client, threadId);
        expect(third._tag === "Approval" && third.toolName).toBe("remove_from_reply_later");
        yield* client["threads.respond"]({ threadId, approvalId: third.id, decision: "approve" });
        expect((yield* Fiber.join(removing)).data).toEqual({ removed: true });
        expect(yield* client["replyLater.list"]()).toEqual([]);
      }),
    ),
  );

  it.live("lists senders and moves one to a destination after approval", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        fake.deliver("INBOX", "This week", {
          from: { name: "Weekly News", address: "news@example.org" },
        });
        fake.signal();
        yield* eventually(
          call(mcp, "list_senders", { query: "news" }).pipe(
            Effect.map((result) => (result.data["total"] === 1 ? result : undefined)),
            Effect.orDie,
          ),
        );

        const declining = yield* Effect.forkChild(
          call(mcp, "set_sender_destination", { address: "news@example.org", destination: "feed" }),
        );
        const first = yield* pendingApproval(client, threadId);
        expect(first._tag === "Approval" && first.toolName).toBe("set_sender_destination");
        expect(first._tag === "Approval" && first.detail).toContain(
          "Move Weekly News <news@example.org> from Inbox to The Feed",
        );
        yield* client["threads.respond"]({ threadId, approvalId: first.id, decision: "decline" });
        const declined = yield* Fiber.join(declining);
        expect(declined.isError).toBe(true);
        expect(declined.text).toContain("declined");
        const feed = yield* call(mcp, "list_senders", { destination: "feed" });
        expect(feed.data["senders"]).toEqual([]);

        const moving = yield* Effect.forkChild(
          call(mcp, "set_sender_destination", { address: "News@Example.org", destination: "feed" }),
        );
        const second = yield* pendingApproval(client, threadId);
        yield* client["threads.respond"]({ threadId, approvalId: second.id, decision: "approve" });
        const moved = yield* Fiber.join(moving);
        expect(moved.data).toEqual({ address: "news@example.org", destination: "feed" });
        const listed = yield* call(mcp, "list_senders", { destination: "feed" });
        expect(listed.data["senders"]).toEqual([
          {
            address: "news@example.org",
            name: "Weekly News",
            destination: "feed",
            notify: "default",
            decision: null,
            messageCount: 1,
            unread: 1,
          },
        ]);
        const inFeed = yield* client["messages.list"]({
          scope: { _tag: "destination", destination: "feed" },
          limit: 10,
        });
        expect(inFeed.messages.map((message) => message.subject)).toEqual(["This week"]);
      }),
    ),
  );

  it.live("sets a sender's notification preference after approval", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        fake.deliver("INBOX", "Plans", { from: { name: "John Doe", address: "john@example.com" } });
        fake.signal();
        yield* eventually(
          call(mcp, "list_senders", { query: "john" }).pipe(
            Effect.map((result) => (result.data["total"] === 1 ? result : undefined)),
            Effect.orDie,
          ),
        );

        const declining = yield* Effect.forkChild(
          call(mcp, "set_sender_notifications", { address: "john@example.com", notify: "always" }),
        );
        const first = yield* pendingApproval(client, threadId);
        expect(first._tag === "Approval" && first.toolName).toBe("set_sender_notifications");
        expect(first._tag === "Approval" && first.detail).toBe(
          "Notify about mail from John Doe <john@example.com>: Default → Always",
        );
        yield* client["threads.respond"]({ threadId, approvalId: first.id, decision: "decline" });
        const declined = yield* Fiber.join(declining);
        expect(declined.isError).toBe(true);
        expect(declined.text).toContain("declined");
        const unchanged = yield* client["senders.list"]({ customNotify: true, limit: 10 });
        expect(unchanged.senders).toEqual([]);

        const setting = yield* Effect.forkChild(
          call(mcp, "set_sender_notifications", { address: "John@Example.com", notify: "always" }),
        );
        const second = yield* pendingApproval(client, threadId);
        yield* client["threads.respond"]({ threadId, approvalId: second.id, decision: "approve" });
        expect((yield* Fiber.join(setting)).data).toEqual({
          address: "john@example.com",
          notify: "always",
        });
        const listed = yield* call(mcp, "list_senders", { query: "john" });
        expect(
          (listed.data["senders"] as ReadonlyArray<{ notify: string }>).map(
            (entry) => entry.notify,
          ),
        ).toEqual(["always"]);
        const custom = yield* client["senders.list"]({ customNotify: true, limit: 10 });
        expect(custom.senders.map((sender) => [sender.address, sender.notify])).toEqual([
          ["john@example.com", "always"],
        ]);
      }),
    ),
  );

  it.live("signs mail the assistant sends and shows it in the approval", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        const [account] = yield* client["accounts.list"]();
        yield* client["accounts.setSignature"]({
          accountId: account!.id,
          signature: "Jane Doe\nExample BV",
        });
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        const sending = yield* Effect.forkChild(
          call(mcp, "send_email", { to: "bob@example.com", subject: "Hello", text: "Hi Bob" }),
        );
        const approval = yield* pendingApproval(client, threadId);
        expect(approval._tag === "Approval" && approval.detail).toContain(
          "Hi Bob\n\n-- \nJane Doe\nExample BV",
        );
        yield* client["threads.respond"]({
          threadId,
          approvalId: approval.id,
          decision: "approve",
        });
        expect((yield* Fiber.join(sending)).isError).toBe(false);
        expect(fake.sent[0]?.raw).toContain("Hi Bob");
        expect(fake.sent[0]?.raw).toMatch(/^-- \r?\nJane Doe\r?\nExample BV/m);

        const full = yield* start("full-access");
        const signed = yield* call(yield* connect(full.endpoint), "send_email", {
          to: "bob@example.com",
          subject: "Again",
          text: "Hi Bob\n\nJane Doe\nExample BV",
        });
        expect(signed.isError).toBe(false);
        expect(fake.sent[1]?.raw).not.toMatch(/^-- /m);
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

const pendingQuestion = (client: Client, threadId: ThreadId) =>
  eventually(
    client["threads.get"]({ threadId }).pipe(
      Effect.map((detail) => {
        const item = detail.items.find(
          (entry) => entry._tag === "Question" && entry.status === "pending",
        );
        return item?._tag === "Question" && detail.thread.status._tag === "awaitingAnswer"
          ? item
          : undefined;
      }),
      Effect.orDie,
    ),
  );

const questionItem = (client: Client, threadId: ThreadId) =>
  client["threads.get"]({ threadId }).pipe(
    Effect.map((detail) => ({
      status: detail.thread.status._tag,
      question: detail.items.find((item) => item._tag === "Question"),
    })),
  );

const tone = {
  question: "Which tone should the reply have?",
  header: "Tone of the reply",
  options: [
    { label: "Formal", description: "Polite and complete" },
    { label: "Casual", description: "Short and friendly" },
  ],
};

const days = {
  question: "Which days work?",
  header: "Days",
  options: [
    { label: "Tuesday", description: "" },
    { label: "Thursday", description: "" },
  ],
  multiSelect: true,
};

describe("ask_user", () => {
  it.live("waits for the answers and returns them to the agent", () =>
    withMcp(({ client, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("full-access");
        const mcp = yield* connect(endpoint);
        const asking = yield* Effect.forkChild(call(mcp, "ask_user", { questions: [tone, days] }));
        const question = yield* pendingQuestion(client, threadId);
        expect(question.questions.map((entry) => [entry.header, entry.multiSelect])).toEqual([
          ["Tone of the", false],
          ["Days", true],
        ]);
        const tooMany = yield* client["threads.answer"]({
          threadId,
          questionId: question.id,
          answers: [["Formal", "Casual"], ["Tuesday"]],
        }).pipe(Effect.flip);
        expect(tooMany.message).toContain("Answer every question");
        yield* client["threads.answer"]({
          threadId,
          questionId: question.id,
          answers: [["Friendly but short"], ["Tuesday", "Thursday"]],
        });
        const result = yield* Fiber.join(asking);
        expect(result.isError).toBe(false);
        expect(result.data["answers"]).toEqual([
          { question: tone.question, answer: "Friendly but short" },
          { question: days.question, answer: "Tuesday, Thursday" },
        ]);
        const after = yield* questionItem(client, threadId);
        expect(after.status).toBe("running");
        expect(after.question?._tag === "Question" && after.question.status).toBe("answered");
        expect(after.question?._tag === "Question" && after.question.answers).toEqual([
          ["Friendly but short"],
          ["Tuesday", "Thursday"],
        ]);
      }),
    ),
  );

  it.live("tells the agent when the user skips", () =>
    withMcp(({ client, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        const asking = yield* Effect.forkChild(call(mcp, "ask_user", { questions: [tone] }));
        const question = yield* pendingQuestion(client, threadId);
        yield* client["threads.answer"]({ threadId, questionId: question.id, answers: null });
        const result = yield* Fiber.join(asking);
        expect(result.isError).toBe(true);
        expect(result.text).toContain("skipped");
        const after = yield* questionItem(client, threadId);
        expect(after.question?._tag === "Question" && after.question.status).toBe("skipped");
        expect(after.status).toBe("running");
      }),
    ),
  );

  it.live("skips a waiting question when the turn is stopped", () =>
    withMcp(({ client, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        yield* Effect.forkChild(call(mcp, "ask_user", { questions: [tone] }).pipe(Effect.exit));
        yield* pendingQuestion(client, threadId);
        yield* client["threads.interrupt"]({ threadId });
        const after = yield* eventually(
          questionItem(client, threadId).pipe(
            Effect.map((state) => (state.status === "idle" ? state : undefined)),
            Effect.orDie,
          ),
        );
        expect(after.question?._tag === "Question" && after.question.status).toBe("skipped");
        const stale = yield* client["threads.answer"]({
          threadId,
          questionId: after.question!.id,
          answers: [["Formal"]],
        }).pipe(Effect.flip);
        expect(stale.reason).toBe("notFound");
      }),
    ),
  );
});

const privacy = { name: "", address: "privacy@example.com" };
const jane = { name: "Jane", address: "jane@example.com" };
const day = 24 * 60 * 60 * 1000;

interface FolderEntry {
  readonly id: string;
  readonly role: string;
}

interface WaitingEntry {
  readonly id: string;
  readonly subject: string;
  readonly due: boolean;
}

const approvals = (client: Client, threadId: ThreadId) =>
  client["threads.get"]({ threadId }).pipe(
    Effect.map((detail) => detail.items.filter((item) => item._tag === "Approval")),
  );

const sentFolderId = (mcp: Effect.Success<ReturnType<typeof connect>>) =>
  call(mcp, "list_folders").pipe(
    Effect.map((result) => {
      const folders = result.data["folders"] as ReadonlyArray<FolderEntry>;
      const sent = folders.find((folder) => folder.role === "sent");
      if (sent === undefined) throw new Error("no Sent folder");
      return sent.id as MailboxId;
    }),
  );

describe("Waiting tools", () => {
  it.live("sends with a reminder only after approval", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        const request = {
          to: "privacy@example.com",
          subject: "Data access request",
          text: "Please send me the data you hold about me.",
          followUpDays: 14,
        };

        const declining = yield* Effect.forkChild(call(mcp, "send_email", request));
        const first = yield* pendingApproval(client, threadId);
        expect(first._tag === "Approval" && first.detail).toContain(
          "Subject: Data access request\nReminder: in 14 days without a reply\n",
        );
        yield* client["threads.respond"]({ threadId, approvalId: first.id, decision: "decline" });
        expect((yield* Fiber.join(declining)).isError).toBe(true);
        expect(fake.sent).toHaveLength(0);
        expect(yield* client["followUps.list"]()).toEqual([]);

        const sending = yield* Effect.forkChild(call(mcp, "send_email", request));
        const second = yield* pendingApproval(client, threadId);
        const before = Date.now();
        yield* client["threads.respond"]({ threadId, approvalId: second.id, decision: "approve" });
        expect((yield* Fiber.join(sending)).isError).toBe(false);
        expect(fake.sent).toHaveLength(1);
        const listed = yield* call(mcp, "list_waiting");
        const entries = listed.data["entries"] as ReadonlyArray<
          WaitingEntry & { remindAt: string }
        >;
        expect(entries).toMatchObject([
          { subject: "Data access request", to: "privacy@example.com", due: false },
        ]);
        expect(Date.parse(entries[0]!.remindAt)).toBeGreaterThanOrEqual(before + 14 * day - 1000);
      }),
    ),
  );

  it.live("refuses a reminder out of range before asking", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        const refused = yield* call(mcp, "send_email", {
          to: "privacy@example.com",
          subject: "Data access request",
          text: "Hello",
          followUpDays: 45,
        }).pipe(Effect.flip);
        expect(String(refused)).toContain("Expected a value between 1 and 30");
        const detail = yield* client["threads.get"]({ threadId });
        expect(detail.items.some((item) => item._tag === "Approval")).toBe(false);
        expect(fake.sent).toHaveLength(0);
        expect(yield* client["followUps.list"]()).toEqual([]);
      }),
    ),
  );

  it.live("adds sent mail after approval and reports an earlier reply", () =>
    withMcp(({ client, fake, start }) =>
      Effect.gen(function* () {
        fake.deliver("Sent", "Data access request", {
          from: jane,
          to: [privacy],
          messageId: "<gdpr@example.com>",
        });
        fake.deliver("INBOX", "Re: Data access request", {
          from: privacy,
          inReplyTo: "<gdpr@example.com>",
          date: new Date(Date.UTC(2026, 11, 12, 9, 0)),
        });
        fake.signal();
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);
        const sentId = yield* sentFolderId(mcp);
        const found = yield* call(mcp, "search_messages", { folderId: sentId });
        const sent = found.data["messages"] as ReadonlyArray<{ id: string; subject: string }>;
        expect(sent.map((message) => message.subject)).toEqual(["Data access request"]);
        yield* eventually(
          call(mcp, "search_messages", { query: "Re: Data access" }).pipe(
            Effect.map((result) =>
              (result.data["messages"] as ReadonlyArray<unknown>).length === 1 ? true : undefined,
            ),
            Effect.orDie,
          ),
        );

        const received = yield* messageIdOf(mcp, "Re: Data access request");
        const refused = yield* call(mcp, "add_to_waiting", { messageId: received, days: 7 });
        expect(refused.isError).toBe(true);
        expect(refused.text).toContain("Only sent mail can wait for a reply");
        expect(yield* approvals(client, threadId)).toEqual([]);

        const args = { messageId: sent[0]!.id, days: 30 };
        const declining = yield* Effect.forkChild(call(mcp, "add_to_waiting", args));
        const first = yield* pendingApproval(client, threadId);
        expect(first._tag === "Approval" && first.toolName).toBe("add_to_waiting");
        expect(first._tag === "Approval" && first.detail).toBe(
          'Add to Waiting:\n• "Data access request" to privacy@example.com\nReminder: in 30 days without a reply',
        );
        yield* client["threads.respond"]({ threadId, approvalId: first.id, decision: "decline" });
        expect((yield* Fiber.join(declining)).text).toContain("declined");
        expect(yield* client["followUps.list"]()).toEqual([]);

        const adding = yield* Effect.forkChild(call(mcp, "add_to_waiting", args));
        const second = yield* pendingApproval(client, threadId);
        yield* client["threads.respond"]({ threadId, approvalId: second.id, decision: "approve" });
        const added = yield* Fiber.join(adding);
        expect(added.isError).toBe(false);
        expect(added.data["lastReplyAt"]).toBe("2026-12-12T09:00:00.000Z");
        const listed = yield* call(mcp, "list_waiting");
        expect(listed.data["entries"]).toMatchObject([
          {
            id: added.data["id"],
            subject: "Data access request",
            to: "privacy@example.com",
            due: false,
            messageId: sent[0]!.id,
          },
        ]);
      }),
    ),
  );

  it.live("lists what is still open and removes an entry after approval", () =>
    withMcp(({ client, start }) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const [account] = yield* client["accounts.list"]();
        const entry = (id: string, subject: string, remindIn: number) =>
          store.insertFollowUp({
            id: id as FollowUpId,
            accountId: account!.id,
            messageIdHeader: `<${id}@example.com>`,
            subject,
            to: [privacy],
            sentAt: new Date(Date.now() - 10 * day).toISOString() as IsoDateTime,
            remindAt: new Date(Date.now() + remindIn * day).toISOString() as IsoDateTime,
          });
        yield* entry("overdue", "Data access request", -1);
        yield* entry("open", "Deletion request", 3);
        const { threadId, endpoint } = yield* start("approval-required");
        const mcp = yield* connect(endpoint);

        const listed = yield* call(mcp, "list_waiting");
        expect(listed.isError).toBe(false);
        expect(
          (listed.data["entries"] as ReadonlyArray<WaitingEntry>).map((item) => [
            item.id,
            item.due,
          ]),
        ).toEqual([
          ["overdue", true],
          ["open", false],
        ]);
        expect(yield* approvals(client, threadId)).toEqual([]);

        const missing = yield* call(mcp, "remove_from_waiting", { id: "unknown" });
        expect(missing.isError).toBe(true);
        expect(missing.text).toContain("not in Waiting");

        const removing = yield* Effect.forkChild(
          call(mcp, "remove_from_waiting", { id: "overdue" }),
        );
        const approval = yield* pendingApproval(client, threadId);
        expect(approval._tag === "Approval" && approval.detail).toBe(
          'Remove from Waiting:\n• "Data access request" to privacy@example.com',
        );
        yield* client["threads.respond"]({
          threadId,
          approvalId: approval.id,
          decision: "approve",
        });
        expect((yield* Fiber.join(removing)).data).toEqual({ removed: true });
        expect((yield* client["followUps.list"]()).map((item) => item.id)).toEqual(["open"]);
      }),
    ),
  );
});

describe("search_messages in a folder that is not synced", () => {
  it.live("syncs the folder first and keeps syncing it", () =>
    withMcp(({ fake, start }) =>
      Effect.gen(function* () {
        fake.deliver("Sent", "GDPR request", { from: jane, to: [privacy] });
        fake.deliver("Sent", "Lunch plans", { from: jane, to: [privacy] });
        const { endpoint } = yield* start("full-access");
        const mcp = yield* connect(endpoint);
        const sentId = yield* sentFolderId(mcp);
        const store = yield* MailStore;
        const before = yield* store.getMailbox(sentId);
        expect(Option.getOrThrow(before).synced).toBe(false);

        const found = yield* call(mcp, "search_messages", { folderId: sentId, query: "GDPR" });
        expect(found.isError).toBe(false);
        expect(
          (found.data["messages"] as ReadonlyArray<{ subject: string }>).map(
            (message) => message.subject,
          ),
        ).toEqual(["GDPR request"]);
        const after = Option.getOrThrow(yield* store.getMailbox(sentId));
        expect(after.synced).toBe(true);
        expect(after.uidValidity).not.toBeNull();
      }),
    ),
  );

  it.live("finds words in the text of the mail it synced", () =>
    withMcp(({ fake, start }) =>
      Effect.gen(function* () {
        fake.deliver("Sent", "Request about my data", {
          from: jane,
          to: [privacy],
          body: "Under the GDPR I ask you to delete my account.",
        });
        fake.deliver("Sent", "Lunch plans", { from: jane, to: [privacy] });
        const { endpoint } = yield* start("full-access");
        const mcp = yield* connect(endpoint);
        const sentId = yield* sentFolderId(mcp);
        const found = yield* call(mcp, "search_messages", { folderId: sentId, query: "GDPR" });
        expect(
          (found.data["messages"] as ReadonlyArray<{ subject: string }>).map(
            (message) => message.subject,
          ),
        ).toEqual(["Request about my data"]);
      }),
    ),
  );

  it.live("refuses a folder that does not exist or belongs to another account", () =>
    withMcp(({ start }) =>
      Effect.gen(function* () {
        const { endpoint } = yield* start("full-access");
        const mcp = yield* connect(endpoint);
        const sentId = yield* sentFolderId(mcp);
        const unknown = yield* call(mcp, "search_messages", { folderId: "no-such-folder" });
        expect(unknown.isError).toBe(true);
        expect(unknown.text).toContain("Folder not found");
        const other = yield* call(mcp, "search_messages", {
          folderId: sentId,
          accountId: "another-account",
        });
        expect(other.isError).toBe(true);
        expect(other.text).toContain("This folder belongs to another account");
        const store = yield* MailStore;
        expect(Option.getOrThrow(yield* store.getMailbox(sentId)).synced).toBe(false);
      }),
    ),
  );

  it.live("fails and says so when the folder cannot be synced", () =>
    withMcp(({ fake, start }) =>
      Effect.gen(function* () {
        fake.deliver("Sent", "GDPR request", { from: jane, to: [privacy] });
        const { endpoint } = yield* start("full-access");
        const mcp = yield* connect(endpoint);
        const sentId = yield* sentFolderId(mcp);
        fake.unreachable = true;
        const result = yield* call(mcp, "search_messages", { folderId: sentId });
        expect(result.isError).toBe(true);
        expect(result.text).toContain(
          "The folder could not be synced: Could not reach the mail server",
        );
      }),
    ),
  );

  it.effect("gives up after 30 seconds", () =>
    Effect.gen(function* () {
      const waiting = yield* Effect.forkChild(Effect.flip(withinSyncLimit(Effect.never)));
      yield* TestClock.adjust("29 seconds");
      expect(waiting.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      expect(yield* Fiber.join(waiting)).toEqual({
        error: "The folder could not be synced within 30 seconds. Try again in a moment.",
      });
    }),
  );
});

describe("search_messages with a date range", () => {
  it.live("pages through a folder without losing messages with equal dates", () =>
    withMcp(({ fake, start }) =>
      Effect.gen(function* () {
        const at = (day: number, hour = 9) => new Date(Date.UTC(2026, 2, day, hour));
        fake.deliver("Sent", "Older", { from: jane, to: [privacy], date: at(2) });
        fake.deliver("Sent", "Equal one", { from: jane, to: [privacy], date: at(4, 10) });
        fake.deliver("Sent", "Equal two", { from: jane, to: [privacy], date: at(4, 10) });
        fake.deliver("Sent", "Newer", { from: jane, to: [privacy], date: at(5) });
        fake.deliver("Sent", "Newest", { from: jane, to: [privacy], date: at(6) });
        const { endpoint } = yield* start("full-access");
        const mcp = yield* connect(endpoint);
        const folderId = yield* sentFolderId(mcp);
        const page = (args: Record<string, unknown>) =>
          call(mcp, "search_messages", { folderId, limit: 3, ...args }).pipe(
            Effect.map(
              (result) =>
                result.data["messages"] as ReadonlyArray<{ subject: string; date: string }>,
            ),
          );

        const first = yield* page({});
        expect(first.map((message) => message.subject)).toEqual(["Newest", "Newer", "Equal two"]);
        const second = yield* page({ until: first.at(-1)?.date });
        expect(second.map((message) => message.subject)).toEqual([
          "Equal two",
          "Equal one",
          "Older",
        ]);
        const third = yield* page({ until: second.at(-1)?.date });
        expect(third.map((message) => message.subject)).toEqual(["Older"]);

        const fromStart = yield* page({ since: "2026-03-04T00:00:00Z", until: second[0]?.date });
        expect(fromStart.map((message) => message.subject)).toEqual(["Equal two", "Equal one"]);
        const invalid = yield* call(mcp, "search_messages", { folderId, since: "last week" }).pipe(
          Effect.flip,
        );
        expect(invalid.message).toContain("Expected a date with a time");
      }),
    ),
  );

  it.live("pages with next through more messages of one date than a page holds", () =>
    withMcp(({ fake, start }) =>
      Effect.gen(function* () {
        const date = new Date(Date.UTC(2026, 2, 4, 10));
        fake.deliver("Sent", "Older", {
          from: jane,
          to: [privacy],
          date: new Date(Date.UTC(2026, 2, 2)),
        });
        for (let index = 1; index <= 60; index++)
          fake.deliver("Sent", `Same day ${index}`, { from: jane, to: [privacy], date });
        const { endpoint } = yield* start("full-access");
        const mcp = yield* connect(endpoint);
        const folderId = yield* sentFolderId(mcp);
        const page = (args: Record<string, unknown>) =>
          call(mcp, "search_messages", { folderId, limit: 50, ...args }).pipe(
            Effect.map(
              (result) =>
                result.data as {
                  readonly messages: ReadonlyArray<{ id: string; subject: string }>;
                  readonly next: string | null;
                },
            ),
          );

        const first = yield* page({});
        expect(first.messages).toHaveLength(50);
        expect(first.messages[0]?.subject).toBe("Same day 60");
        expect(first.next).toEqual(expect.any(String));
        const last = first.messages.at(-1)!;
        expect(last.subject).toBe("Same day 11");
        const moved = yield* call(mcp, "move_messages", {
          messageIds: [last.id],
          destination: "archive",
        });
        expect(moved.isError).toBe(false);

        const second = yield* page({ cursor: first.next });
        expect(second.messages.map((message) => message.subject)).toEqual([
          ...Array.from({ length: 10 }, (_, index) => `Same day ${10 - index}`),
          "Older",
        ]);
        expect(second.next).toBeNull();

        const invalid = yield* call(mcp, "search_messages", { folderId, cursor: "nonsense" });
        expect(invalid.isError).toBe(true);
        expect(invalid.text).toContain("This cursor is not valid");
      }),
    ),
  );
});
