import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import {
  ACCESS_TOKEN_LIMIT,
  ACCESS_TOKEN_PREFIX,
  type AccessLevel,
  type AccessTokenCreated,
} from "@kinglet/contracts";
import { Effect, Layer, type Scope } from "effect";
import { HttpRouter } from "effect/http";
import { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { AgentMcp } from "../src/agents/AgentMcp.ts";
import {
  accessRefusal,
  CLEANUP_REFUSAL,
  NO_SEND_REFUSAL,
  READ_ONLY_REFUSAL,
} from "../src/agents/mcp/MailTools.ts";
import { McpRoute } from "../src/agents/mcp/McpRoute.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { call, connect, messageIdOf } from "./support/mcpClient.ts";
import { buildTestApp, makeTestApp } from "./support/testApp.ts";

interface Harness {
  readonly client: Client;
  readonly fake: FakeMailServer;
  readonly url: string;
  readonly grant: (name: string, level: AccessLevel) => Effect.Effect<AccessTokenCreated>;
  readonly as: (
    created: AccessTokenCreated,
  ) => ReturnType<typeof connect> extends Effect.Effect<infer A, infer E, infer R>
    ? Effect.Effect<A, E, R>
    : never;
}

const withAccess = <A, E>(
  body: (harness: Harness) => Effect.Effect<A, E, Scope.Scope | SqlClient.SqlClient>,
) => {
  const fake = new FakeMailServer();
  fake.addFolder("Trash", "trash");
  fake.addFolder("Trash/Old project", "other");
  fake.deliver("INBOX", "Invoice 42");
  fake.deliver("INBOX", "Lunch on Thursday?");
  const app = buildTestApp({ fake }, AgentMcp.layer);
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
    const url = (yield* client["agentAccess.list"]()).url ?? "";
    return yield* body({
      client,
      fake,
      url,
      grant: (name, level) => client["agentAccess.create"]({ name, level }).pipe(Effect.orDie),
      as: (created) => connect({ url, headers: { Authorization: `Bearer ${created.token}` } }),
    });
  }).pipe(Effect.scoped, Effect.provide(server));
};

const folderSubjects = (fake: FakeMailServer, path: string) =>
  fake.folders.get(path)?.messages.map((message) => message.header.subject);

const inboxSubjects = (fake: FakeMailServer) => folderSubjects(fake, "INBOX");

describe("access levels", () => {
  it("allows each level what the one before it allows and never what needs the user", () => {
    expect(accessRefusal("read", "read")).toBeNull();
    expect(accessRefusal("read", "triage")).toBe(READ_ONLY_REFUSAL);
    expect(accessRefusal("read", "cleanup")).toBe(CLEANUP_REFUSAL);
    expect(accessRefusal("triage", "triage")).toBeNull();
    expect(accessRefusal("triage", "cleanup")).toBe(CLEANUP_REFUSAL);
    expect(accessRefusal("cleanup", "triage")).toBeNull();
    expect(accessRefusal("cleanup", "cleanup")).toBeNull();
    expect(accessRefusal("cleanup", { user: NO_SEND_REFUSAL })).toBe(NO_SEND_REFUSAL);
  });
});

describe("access tokens", () => {
  it.live("creates a token, shows it once and keeps only a hash", () =>
    withAccess(({ client, url, grant }) =>
      Effect.gen(function* () {
        expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
        const created = yield* grant("  Claude Code  ", "read");
        expect(created.token.startsWith(ACCESS_TOKEN_PREFIX)).toBe(true);
        expect(created.token.length).toBeGreaterThan(40);
        const listed = yield* client["agentAccess.list"]();
        expect(listed.tokens).toEqual([
          {
            id: created.info.id,
            name: "Claude Code",
            level: "read",
            createdAt: created.info.createdAt,
            lastUsedAt: null,
          },
        ]);
        expect(JSON.stringify(listed)).not.toContain(created.token);
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql`SELECT * FROM access_tokens`;
        expect(rows).toHaveLength(1);
        expect(JSON.stringify(rows)).not.toContain(created.token);
      }),
    ),
  );

  it.live("refuses an empty or too long name and a token past the limit", () =>
    withAccess(({ client, grant }) =>
      Effect.gen(function* () {
        const empty = yield* client["agentAccess.create"]({ name: "   ", level: "read" }).pipe(
          Effect.flip,
        );
        expect(empty.reason).toBe("invalidName");
        const long = yield* client["agentAccess.create"]({
          name: "x".repeat(61),
          level: "read",
        }).pipe(Effect.flip);
        expect(long.reason).toBe("invalidName");
        for (let index = 0; index < ACCESS_TOKEN_LIMIT; index++) {
          yield* grant(`Agent ${index}`, "read");
        }
        const extra = yield* client["agentAccess.create"]({ name: "One more", level: "read" }).pipe(
          Effect.flip,
        );
        expect(extra.reason).toBe("limit");
        expect(extra.message).toContain("Revoke one first");
      }),
    ),
  );

  it.live("reports no endpoint when the MCP server is not running", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      expect((yield* client["agentAccess.list"]()).url).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake: new FakeMailServer() }))),
  );

  it.live("lets a read token search and read but change nothing", () =>
    withAccess(({ client, fake, grant, as }) =>
      Effect.gen(function* () {
        const mcp = yield* as(yield* grant("Claude Code", "read"));
        const accounts = yield* call(mcp, "list_accounts");
        expect(accounts.text).toContain("jane@example.com");
        const id = yield* messageIdOf(mcp, "Invoice 42");
        const read = yield* call(mcp, "read_message", { messageId: id });
        expect(read.data["text"]).toContain("Body of Invoice 42");
        expect(read.data["unread"]).toBe(true);
        expect((yield* call(mcp, "list_reply_later")).isError).toBe(false);
        expect((yield* call(mcp, "list_senders")).isError).toBe(false);

        const refusals = [
          yield* call(mcp, "move_messages", { messageIds: [id], destination: "archive" }),
          yield* call(mcp, "mark_messages", { messageIds: [id], read: true }),
          yield* call(mcp, "add_to_reply_later", { messageId: id }),
          yield* call(mcp, "set_sender_destination", {
            address: "sender@example.com",
            destination: "feed",
          }),
          yield* call(mcp, "set_sender_notifications", {
            address: "sender@example.com",
            notify: "never",
          }),
        ];
        for (const refusal of refusals) {
          expect(refusal.isError).toBe(true);
          expect(refusal.text).toContain("read-only");
        }
        expect(inboxSubjects(fake)).toEqual(["Invoice 42", "Lunch on Thursday?"]);
        expect(fake.seenFlagsSet).toEqual([]);
        expect(yield* client["replyLater.list"]()).toEqual([]);
      }),
    ),
  );

  it.live("lets a triage token organise mail without an approval", () =>
    withAccess(({ client, fake, grant, as }) =>
      Effect.gen(function* () {
        const mcp = yield* as(yield* grant("Codex", "triage"));
        const id = yield* messageIdOf(mcp, "Invoice 42");
        const moved = yield* call(mcp, "move_messages", {
          messageIds: [id],
          destination: "archive",
        });
        expect(moved.isError).toBe(false);
        expect(fake.folders.get("Archive")?.messages.map((m) => m.header.subject)).toEqual([
          "Invoice 42",
        ]);
        const lunch = yield* messageIdOf(mcp, "Lunch on Thursday?");
        const flagged = yield* call(mcp, "mark_messages", { messageIds: [lunch], flagged: true });
        expect(flagged.isError).toBe(false);
        const later = yield* call(mcp, "add_to_reply_later", { messageId: lunch });
        expect(later.isError).toBe(false);
        expect(yield* client["replyLater.list"]()).toHaveLength(1);
        const removed = yield* call(mcp, "remove_from_reply_later", { id: later.data["id"] });
        expect(removed.isError).toBe(false);
        expect(yield* client["threads.list"]()).toEqual([]);
      }),
    ),
  );

  it.live("lets a read token list Waiting and only a triage token change it", () =>
    withAccess(({ client, fake, grant, as }) =>
      Effect.gen(function* () {
        fake.deliver("Sent", "Data access request", {
          from: { name: "Jane", address: "jane@example.com" },
          to: [{ name: "", address: "privacy@example.com" }],
        });
        const reader = yield* as(yield* grant("Claude Code", "read"));
        const folders = (yield* call(reader, "list_folders")).data["folders"] as ReadonlyArray<{
          id: string;
          role: string;
        }>;
        const sent = folders.find((folder) => folder.role === "sent");
        const found = yield* call(reader, "search_messages", { folderId: sent?.id });
        const [request] = found.data["messages"] as ReadonlyArray<{ id: string }>;
        expect(request).toBeDefined();
        const listed = yield* call(reader, "list_waiting");
        expect(listed.isError).toBe(false);
        expect(listed.data["entries"]).toEqual([]);
        const refused = yield* call(reader, "add_to_waiting", { messageId: request!.id, days: 14 });
        expect(refused.isError).toBe(true);
        expect(refused.text).toContain("read-only");
        expect(yield* client["followUps.list"]()).toEqual([]);

        const triage = yield* as(yield* grant("Codex", "triage"));
        const added = yield* call(triage, "add_to_waiting", { messageId: request!.id, days: 14 });
        expect(added.isError).toBe(false);
        const [entry] = yield* client["followUps.list"]();
        expect(entry?.id).toBe(added.data["id"]);
        const kept = yield* call(reader, "remove_from_waiting", { id: entry!.id });
        expect(kept.isError).toBe(true);
        expect(kept.text).toContain("read-only");
        expect(yield* client["followUps.list"]()).toHaveLength(1);
        const removed = yield* call(triage, "remove_from_waiting", { id: entry!.id });
        expect(removed.data).toEqual({ removed: true });
        expect(yield* client["followUps.list"]()).toEqual([]);
        expect(yield* client["threads.list"]()).toEqual([]);
      }),
    ),
  );

  it.live("keeps a triage token out of Trash and never lets a token send or ask", () =>
    withAccess(({ fake, grant, as }) =>
      Effect.gen(function* () {
        const mcp = yield* as(yield* grant("Codex", "triage"));
        const id = yield* messageIdOf(mcp, "Invoice 42");
        const trashRole = yield* call(mcp, "move_messages", {
          messageIds: [id],
          destination: "trash",
        });
        expect(trashRole.isError).toBe(true);
        expect(trashRole.text).toContain(
          "Moving mail to Trash and unsubscribing need the Clean up level",
        );
        const folders = (yield* call(mcp, "list_folders")).data["folders"] as ReadonlyArray<{
          id: string;
          role: string;
        }>;
        const trash = folders.find((folder) => folder.role === "trash");
        expect(trash).toBeDefined();
        const trashFolder = yield* call(mcp, "move_messages", {
          messageIds: [id],
          folderId: trash?.id,
        });
        expect(trashFolder.isError).toBe(true);
        expect(trashFolder.text).toContain("Clean up level");
        const underTrash = folders.find((folder) => folder.role === "other");
        const subfolder = yield* call(mcp, "move_messages", {
          messageIds: [id],
          folderId: underTrash?.id,
        });
        expect(subfolder.isError).toBe(true);
        expect(subfolder.text).toContain("Clean up level");
        const deleted = yield* call(mcp, "delete_messages", { messageIds: [id] });
        expect(deleted.isError).toBe(true);
        expect(deleted.text).toContain("Clean up level");
        expect(inboxSubjects(fake)).toEqual(["Invoice 42", "Lunch on Thursday?"]);

        const sent = yield* call(mcp, "send_email", {
          to: "Bob <bob@example.com>",
          subject: "Hello",
          text: "Hi Bob",
        });
        expect(sent.isError).toBe(true);
        expect(sent.text).toContain("cannot send mail");
        expect(fake.sent).toHaveLength(0);

        const asked = yield* call(mcp, "ask_user", {
          questions: [
            {
              header: "Archive",
              question: "Archive it?",
              options: [
                { label: "Yes", description: "Archive the invoice" },
                { label: "No", description: "Leave it in the inbox" },
              ],
            },
          ],
        });
        expect(asked.isError).toBe(true);
        expect(asked.text).toContain("cannot ask questions");
      }),
    ),
  );

  it.live("lets a cleanup token move mail to Trash but never delete it for good", () =>
    withAccess(({ client, fake, grant, as }) =>
      Effect.gen(function* () {
        const mcp = yield* as(yield* grant("Claude Code", "cleanup"));
        const invoice = yield* messageIdOf(mcp, "Invoice 42");
        const lunch = yield* messageIdOf(mcp, "Lunch on Thursday?");
        const flagged = yield* call(mcp, "mark_messages", { messageIds: [lunch], flagged: true });
        expect(flagged.isError).toBe(false);
        const deleted = yield* call(mcp, "delete_messages", { messageIds: [invoice] });
        expect(deleted.isError).toBe(false);
        expect(deleted.data["deleted"]).toBe(1);
        expect(folderSubjects(fake, "Trash")).toEqual(["Invoice 42"]);
        expect(inboxSubjects(fake)).toEqual(["Lunch on Thursday?"]);

        const trash = (yield* client["mailboxes.list"]()).find((box) => box.role === "trash");
        if (trash === undefined) throw new Error("no trash");
        yield* client["mailboxes.open"]({ mailboxId: trash.id });
        const trashed = yield* eventually(
          client["messages.list"]({
            scope: { _tag: "mailbox", mailboxId: trash.id },
            limit: 10,
          }).pipe(Effect.map((result) => result.messages[0]?.id)),
        );
        const mixed = yield* call(mcp, "delete_messages", { messageIds: [lunch, trashed] });
        expect(mixed.isError).toBe(true);
        expect(mixed.text).toContain("cannot delete mail permanently");
        expect(inboxSubjects(fake)).toEqual(["Lunch on Thursday?"]);
        expect(folderSubjects(fake, "Trash")).toEqual(["Invoice 42"]);
        const purge = yield* call(mcp, "delete_messages", { messageIds: [trashed] });
        expect(purge.isError).toBe(true);
        expect(folderSubjects(fake, "Trash")).toEqual(["Invoice 42"]);

        const moved = yield* call(mcp, "move_messages", {
          messageIds: [lunch],
          destination: "trash",
        });
        expect(moved.isError).toBe(false);
        expect(inboxSubjects(fake)).toEqual([]);
        expect(folderSubjects(fake, "Trash")).toEqual(["Invoice 42", "Lunch on Thursday?"]);
        expect(yield* client["threads.list"]()).toEqual([]);

        const sent = yield* call(mcp, "send_email", {
          to: "Bob <bob@example.com>",
          subject: "Hello",
          text: "Hi Bob",
        });
        expect(sent.isError).toBe(true);
        expect(sent.text).toContain("cannot send mail");
        expect(fake.sent).toHaveLength(0);
      }),
    ),
  );

  it.live("records the last use and refuses a revoked token", () =>
    withAccess(({ client, url, grant, as }) =>
      Effect.gen(function* () {
        const created = yield* grant("Claude Code", "read");
        const mcp = yield* as(created);
        expect((yield* call(mcp, "list_accounts")).isError).toBe(false);
        const used = (yield* client["agentAccess.list"]()).tokens[0]?.lastUsedAt;
        expect(used).not.toBeNull();
        expect((yield* call(mcp, "list_accounts")).isError).toBe(false);
        expect((yield* client["agentAccess.list"]()).tokens[0]?.lastUsedAt).toBe(used);

        const forged = yield* connect({
          url,
          headers: { Authorization: `Bearer ${ACCESS_TOKEN_PREFIX}not-a-token` },
        });
        const denied = yield* call(forged, "list_accounts").pipe(Effect.flip);
        expect(String(denied)).toContain("expired agent token");

        yield* client["agentAccess.revoke"]({ id: created.info.id });
        expect((yield* client["agentAccess.list"]()).tokens).toEqual([]);
        const revoked = yield* call(mcp, "list_accounts").pipe(Effect.flip);
        expect(String(revoked)).toContain("expired agent token");
      }),
    ),
  );
});
