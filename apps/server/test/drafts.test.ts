import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { DraftError, type MailEvent, type MessageId } from "@kinglet/contracts";
import { Effect, Layer, Queue, Stream } from "effect";
import { SqlClient } from "effect/sql";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect } from "vitest";
import { DraftStore } from "../src/mail/DraftStore.ts";
import { migrations } from "../src/persistence/migrations.ts";
import { makeSqlLayer } from "../src/persistence/Sql.ts";
import { addAccount, content, draftRow, draftRows, newDraftId } from "./support/drafts.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, makeClient, withApp, type Client } from "./support/mailClient.ts";
import { makeTempHome, makeTestApp } from "./support/testApp.ts";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const draftError = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (error instanceof DraftError ? error : null)),
  );

const fillOpenDrafts = (accountId: string, count: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = new Date().toISOString();
    yield* sql`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})
      INSERT INTO drafts (id, account_id, version, state, to_text, cc_text, bcc_text, subject,
        body, content_hash, created_at, updated_at, updated_on)
      SELECT 'filler-' || i, ${accountId}, 1, 'open', '', '', '', '', '', 'hash-' || i,
        ${at}, ${at}, 'Home Mac'
      FROM n
    `;
  }).pipe(Effect.orDie);

const inboxMessage = (client: Client, subject: string) =>
  Effect.gen(function* () {
    const scope = yield* inboxScope(client);
    const message = yield* eventually(
      client["messages.list"]({ scope, limit: 50 }).pipe(
        Effect.map((result) => result.messages.find((entry) => entry.subject === subject)),
      ),
    );
    yield* client["messages.get"]({ messageId: message.id });
    return message.id;
  });

describe("the save rule", () => {
  it.live(
    "creates a draft for an unknown id and stores the next version from the current one",
    () =>
      withApp(new FakeMailServer(), (client) =>
        Effect.gen(function* () {
          const accountId = yield* addAccount(client);
          const id = newDraftId();
          const typed = content(accountId, { cc: "carol@" });
          const first = yield* client["drafts.save"]({ id, baseVersion: 0, content: typed });
          expect(first).toMatchObject({ id, version: 1, copy: null });
          const second = yield* client["drafts.save"]({
            id,
            baseVersion: 1,
            content: { ...typed, text: "Friday works, see you at noon" },
          });
          expect(second).toMatchObject({ id, version: 2, copy: null });
          const saved = yield* client["drafts.get"]({ id });
          expect(saved).toMatchObject({
            id,
            version: 2,
            cc: "carol@",
            text: "Friday works, see you at noon",
            copy: null,
            sendUncertain: false,
          });
          expect((yield* draftRows).length).toBe(1);
        }),
      ),
  );

  it.live("acknowledges a repeated first save and the same content in any state", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const typed = content(accountId);
        const saves = yield* Effect.all(
          [1, 2, 3].map(() => client["drafts.save"]({ id, baseVersion: 0, content: typed })),
          { concurrency: "unbounded" },
        );
        expect(saves.map((saved) => saved.version)).toEqual([1, 1, 1]);
        expect((yield* draftRows).length).toBe(1);
        yield* client["drafts.save"]({ id, baseVersion: 1, content: { ...typed, text: "Later" } });
        const stale = yield* client["drafts.save"]({
          id,
          baseVersion: 1,
          content: { ...typed, text: "Later" },
        });
        expect(stale).toMatchObject({ id, version: 2, copy: null });
        yield* client["drafts.discard"]({ id });
        const ended = yield* client["drafts.save"]({
          id,
          baseVersion: 2,
          content: { ...typed, text: "Later" },
        });
        expect(ended).toMatchObject({ id, version: 2, copy: null });
        expect((yield* draftRows).length).toBe(1);
        expect(yield* client["drafts.list"]()).toEqual([]);
      }),
    ),
  );

  it.live("keeps different text from an older version as a copy of the changed draft", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const typed = content(accountId);
        yield* client["drafts.save"]({ id, baseVersion: 0, content: typed });
        yield* client["drafts.save"]({ id, baseVersion: 1, content: { ...typed, text: "Mac" } });
        const copied = yield* client["drafts.save"]({
          id,
          baseVersion: 1,
          content: { ...typed, text: "iPhone" },
        });
        expect(copied.id).not.toBe(id);
        expect(copied).toMatchObject({
          version: 1,
          copy: { of: id, reason: "changed", on: "Jane's Mac mini" },
        });
        expect((yield* client["drafts.get"]({ id }))?.text).toBe("Mac");
        expect((yield* client["drafts.get"]({ id: copied.id }))?.copy?.of).toBe(id);
        const listed = yield* client["drafts.list"]();
        expect(listed.map((draft) => [draft.id, draft.copy?.reason ?? null]).toSorted()).toEqual(
          [
            [id, null],
            [copied.id, "changed"],
          ].toSorted(),
        );
      }),
    ),
  );

  it.live("answers a repeated save that became a copy with the same copy", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const typed = content(accountId);
        const changed = newDraftId();
        yield* client["drafts.save"]({ id: changed, baseVersion: 0, content: typed });
        yield* client["drafts.save"]({
          id: changed,
          baseVersion: 1,
          content: { ...typed, text: "Mac" },
        });
        const phone = { ...typed, text: "iPhone" };
        const first = yield* client["drafts.save"]({ id: changed, baseVersion: 1, content: phone });
        const again = yield* client["drafts.save"]({ id: changed, baseVersion: 1, content: phone });
        expect(again).toEqual(first);
        expect(again.copy).toMatchObject({ of: changed, reason: "changed" });

        const deleted = newDraftId();
        yield* client["drafts.save"]({ id: deleted, baseVersion: 0, content: typed });
        yield* client["drafts.discard"]({ id: deleted });
        const kept = { ...typed, text: "Still typing" };
        const copied = yield* client["drafts.save"]({ id: deleted, baseVersion: 1, content: kept });
        expect(
          yield* client["drafts.save"]({ id: deleted, baseVersion: 1, content: kept }),
        ).toEqual(copied);
        expect((yield* draftRows).filter((row) => row.copy_of !== null)).toHaveLength(2);
      }),
    ),
  );

  it.live("keeps text for a deleted, sent or sending draft as a new draft", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const accountId = yield* addAccount(client);
        const typed = content(accountId);
        const deleted = newDraftId();
        yield* client["drafts.save"]({ id: deleted, baseVersion: 0, content: typed });
        yield* client["drafts.discard"]({ id: deleted });
        const afterDelete = yield* client["drafts.save"]({
          id: deleted,
          baseVersion: 1,
          content: { ...typed, text: "Still typing" },
        });
        expect(afterDelete.copy).toMatchObject({ of: deleted, reason: "discarded" });
        expect(yield* client["drafts.get"]({ id: deleted })).toBeNull();

        const sent = newDraftId();
        yield* client["drafts.send"]({ id: sent, baseVersion: 0, content: typed });
        const afterSend = yield* client["drafts.save"]({
          id: sent,
          baseVersion: 1,
          content: { ...typed, text: "One more thing" },
        });
        expect(afterSend.copy).toMatchObject({ of: sent, reason: "sent" });

        const sending = newDraftId();
        yield* client["drafts.save"]({ id: sending, baseVersion: 0, content: typed });
        yield* sql`UPDATE drafts SET state = 'sending' WHERE id = ${sending}`;
        const whileSending = yield* client["drafts.save"]({
          id: sending,
          baseVersion: 1,
          content: { ...typed, text: "Typed while sending" },
        });
        expect(whileSending.copy).toMatchObject({ of: sending, reason: "sent" });
        yield* sql`UPDATE drafts SET state = 'open' WHERE id = ${sending}`;
      }),
    ),
  );

  it.live("deletes a draft and succeeds for an ended or unknown one", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        yield* client["drafts.save"]({ id, baseVersion: 0, content: content(accountId) });
        yield* client["drafts.discard"]({ id });
        yield* client["drafts.discard"]({ id });
        yield* client["drafts.discard"]({ id: newDraftId() });
        expect(yield* client["drafts.get"]({ id })).toBeNull();
        const row = yield* draftRow(id);
        expect(row).toMatchObject({ state: "discarded", body: "", to_text: "", subject: "" });
        expect(row?.ended_at).not.toBeNull();
      }),
    ),
  );

  it.live("publishes DraftsChanged with the version, and null once the draft ended", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const received = yield* Queue.unbounded<MailEvent>();
        yield* client["mail.events"]().pipe(
          Stream.filter((event) => event._tag === "DraftsChanged"),
          Stream.runForEach((event) => Queue.offer(received, event)),
          Effect.forkScoped,
        );
        yield* Effect.sleep("50 millis");
        const id = newDraftId();
        yield* client["drafts.save"]({ id, baseVersion: 0, content: content(accountId) });
        yield* client["drafts.discard"]({ id });
        const events = [yield* Queue.take(received), yield* Queue.take(received)];
        expect(events).toEqual([
          { _tag: "DraftsChanged", id, version: 1 },
          { _tag: "DraftsChanged", id, version: null },
        ]);
      }),
    ),
  );
});

describe("reply headers", () => {
  it.live("reads the original's headers on a new reply target and keeps them otherwise", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Lunch on Friday?", {
      messageId: "<lunch@example.com>",
      references: ["<plans@example.com>"],
    });
    fake.deliver("INBOX", "Re: Lunch on Friday?", { messageId: "<noon@example.com>" });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const lunch = yield* inboxMessage(client, "Lunch on Friday?");
        const noon = yield* inboxMessage(client, "Re: Lunch on Friday?");
        const id = newDraftId();
        const reply = content(accountId, {
          subject: "Re: Lunch on Friday?",
          replyToMessageId: lunch,
        });
        yield* client["drafts.save"]({ id, baseVersion: 0, content: reply });
        expect((yield* client["drafts.get"]({ id }))?.replyHeaders).toEqual({
          messageIdHeader: "<lunch@example.com>",
          references: ["<plans@example.com>"],
        });
        yield* client["drafts.save"]({
          id,
          baseVersion: 1,
          content: {
            ...reply,
            text: "Friday works for me",
            replyHeaders: { messageIdHeader: "<other@example.com>", references: [] },
          },
        });
        expect((yield* client["drafts.get"]({ id }))?.replyHeaders?.messageIdHeader).toBe(
          "<lunch@example.com>",
        );
        yield* client["drafts.save"]({
          id,
          baseVersion: 2,
          content: { ...reply, text: "Noon works", replyToMessageId: noon },
        });
        const retargeted = yield* client["drafts.get"]({ id });
        expect(retargeted?.replyHeaders?.messageIdHeader).toBe("<noon@example.com>");
        const [summary] = yield* client["drafts.list"]();
        expect(summary).toMatchObject({
          mode: "reply",
          preview: "Noon works",
          replyTo: { messageId: noon, messageIdHeader: "<noon@example.com>" },
        });
        const gone = newDraftId();
        yield* client["drafts.save"]({
          id: gone,
          baseVersion: 0,
          content: {
            ...reply,
            replyToMessageId: "moved-away" as MessageId,
            replyHeaders: {
              messageIdHeader: "<moved@example.com>",
              references: ["<a@example.com>"],
            },
          },
        });
        expect((yield* client["drafts.get"]({ id: gone }))?.replyHeaders).toEqual({
          messageIdHeader: "<moved@example.com>",
          references: ["<a@example.com>"],
        });
      }),
    );
  });
});

describe("limits", () => {
  it.live("refuses text over 256 KB of UTF-8 and fields over 10,000 characters", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        const atLimit = "é".repeat(128 * 1024);
        const saved = yield* client["drafts.save"]({
          id,
          baseVersion: 0,
          content: content(accountId, { text: atLimit }),
        });
        expect(saved.version).toBe(1);
        const tooLong = yield* draftError(
          client["drafts.save"]({
            id,
            baseVersion: 1,
            content: content(accountId, { text: `${atLimit}a` }),
          }),
        );
        expect(tooLong).toMatchObject({
          reason: "tooLarge",
          message: "This draft is too long to save (over 256 KB)",
        });
        const fields = [
          ["to", "The To field is too long to save (over 10,000 characters)"],
          ["cc", "The Cc field is too long to save (over 10,000 characters)"],
          ["bcc", "The Bcc field is too long to save (over 10,000 characters)"],
          ["subject", "The subject is too long to save (over 10,000 characters)"],
        ] as const;
        for (const [field, message] of fields) {
          const long = content(accountId, { [field]: "x".repeat(10_001) });
          const request = { id, baseVersion: 1, content: long };
          const calls = [
            Effect.asVoid(client["drafts.save"](request)),
            Effect.asVoid(client["drafts.send"](request)),
          ];
          for (const call of calls) {
            expect(yield* draftError(call)).toMatchObject({ reason: "tooLarge", message });
          }
        }
        expect((yield* client["drafts.get"]({ id }))?.version).toBe(1);
      }),
    ),
  );

  it.live("refuses a new draft at 1,000 open drafts but still saves existing ones", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        const id = newDraftId();
        yield* client["drafts.save"]({ id, baseVersion: 0, content: content(accountId) });
        yield* fillOpenDrafts(accountId, 999);
        const refused = yield* draftError(
          client["drafts.save"]({ id: newDraftId(), baseVersion: 0, content: content(accountId) }),
        );
        expect(refused).toMatchObject({
          reason: "tooMany",
          message: "Too many drafts. Delete some in Drafts.",
        });
        const updated = yield* client["drafts.save"]({
          id,
          baseVersion: 1,
          content: content(accountId, { text: "Still allowed" }),
        });
        expect(updated.version).toBe(2);
        const copy = yield* draftError(
          client["drafts.save"]({
            id,
            baseVersion: 1,
            content: content(accountId, { text: "A copy would be one more" }),
          }),
        );
        expect(copy?.reason).toBe("tooMany");
      }),
    ),
  );

  it.live("refuses a draft for an account that is not in Kinglet", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        yield* addAccount(client);
        const error = yield* draftError(
          client["drafts.save"]({
            id: newDraftId(),
            baseVersion: 0,
            content: content("removed-account" as never),
          }),
        );
        expect(error).toMatchObject({
          reason: "account",
          message: "This account is no longer in Kinglet. Choose another From.",
        });
      }),
    ),
  );
});

describe("retention", () => {
  it.live("deletes an account's drafts with the account", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const accountId = yield* addAccount(client);
        yield* client["drafts.save"]({
          id: newDraftId(),
          baseVersion: 0,
          content: content(accountId),
        });
        yield* client["accounts.remove"]({ accountId });
        expect(yield* client["drafts.list"]()).toEqual([]);
        expect(yield* draftRows).toEqual([]);
      }),
    ),
  );

  it.live("forgets sent and deleted drafts 30 days after they ended", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const drafts = yield* DraftStore;
        const accountId = yield* addAccount(client);
        const ids = [newDraftId(), newDraftId(), newDraftId(), newDraftId()] as const;
        for (const id of ids) {
          yield* client["drafts.save"]({ id, baseVersion: 0, content: content(accountId) });
        }
        const [old, recent, sent, open] = ids;
        yield* client["drafts.discard"]({ id: old });
        yield* client["drafts.discard"]({ id: recent });
        yield* sql`UPDATE drafts SET ended_at = ${daysAgo(31)} WHERE id = ${old}`;
        yield* sql`UPDATE drafts SET ended_at = ${daysAgo(29)} WHERE id = ${recent}`;
        yield* sql`
          UPDATE drafts SET state = 'sent', ended_at = ${daysAgo(30.01)}, updated_at = ${daysAgo(40)}
          WHERE id = ${sent}
        `;
        yield* sql`UPDATE drafts SET updated_at = ${daysAgo(90)} WHERE id = ${open}`;
        yield* drafts.purge;
        expect((yield* draftRows).map((row) => row.id).toSorted()).toEqual(
          [recent, open].toSorted(),
        );
      }),
    ),
  );

  it.live("purges old tombstones when the host starts", () => {
    const home = makeTempHome();
    const fake = new FakeMailServer();
    const id = newDraftId();
    return Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const client = yield* makeClient;
        const accountId = yield* addAccount(client);
        yield* client["drafts.save"]({ id, baseVersion: 0, content: content(accountId) });
        yield* client["drafts.discard"]({ id });
      }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, home })));
      const db = new DatabaseSync(NodePath.join(home, "userdata", "kinglet.sqlite"));
      try {
        db.prepare("UPDATE drafts SET ended_at = ? WHERE id = ?").run(daysAgo(31), id);
      } finally {
        db.close();
      }
      const rows = yield* draftRows.pipe(Effect.provide(makeTestApp({ fake, home })));
      expect(rows).toEqual([]);
    });
  });

  it.effect("adds the drafts table to an existing profile", () =>
    Effect.gen(function* () {
      const file = NodePath.join(makeTempHome(), "kinglet.sqlite");
      const before = Object.fromEntries(
        Object.entries(migrations).filter(([name]) => name < "0029"),
      );
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO accounts (id, provider, preset, email, display_name, config_json,
            sync_status_json, created_at)
          VALUES ('acc-1', 'imap', 'custom', 'jane@example.com', 'Jane', '{}', '{}',
            '2026-12-01T00:00:00.000Z')
        `;
      }).pipe(
        Effect.provide(
          SqliteMigrator.layer({ loader: SqliteMigrator.fromRecord(before) }).pipe(
            Layer.provideMerge(SqliteClient.layer({ filename: file })),
          ),
        ),
      );
      const rows = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO drafts (id, account_id, version, state, to_text, cc_text, bcc_text, subject,
            body, content_hash, created_at, updated_at, updated_on)
          VALUES ('d-1', 'acc-1', 1, 'open', 'bob@example.com', '', '', 'Lunch', 'Noon',
            'hash', '2026-12-19T14:32:05.000Z', '2026-12-19T14:32:05.000Z', 'Home Mac')
        `;
        yield* sql`DELETE FROM accounts WHERE id = 'acc-1'`;
        return yield* sql<{ readonly n: number }>`SELECT count(*) AS n FROM drafts`;
      }).pipe(Effect.provide(makeSqlLayer(file)));
      expect(rows[0]?.n).toBe(0);
    }),
  );
});
