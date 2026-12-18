import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { migrations } from "../src/persistence/migrations.ts";
import { makeSqlLayer } from "../src/persistence/Sql.ts";

const countMigrations = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ n: number }>`SELECT count(*) AS n FROM effect_sql_migrations`;
  return rows[0]?.n ?? 0;
});

it.effect("runs each migration once across restarts", () =>
  Effect.gen(function* () {
    const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-sql-"));
    const file = NodePath.join(dir, "kinglet.sqlite");
    const first = yield* countMigrations.pipe(Effect.provide(makeSqlLayer(file)));
    const second = yield* countMigrations.pipe(Effect.provide(makeSqlLayer(file)));
    expect(first).toBeGreaterThan(0);
    expect(second).toBe(first);
  }),
);

it.effect("keeps Screener senders when adding destinations to an existing database", () =>
  Effect.gen(function* () {
    const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-sql-"));
    const file = NodePath.join(dir, "kinglet.sqlite");
    const before = Object.fromEntries(Object.entries(migrations).filter(([name]) => name < "0012"));
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO senders (address, name, decision, decided_at, source, suggestion_category,
          suggestion_reason, suggestion_provider, suggested_at)
        VALUES
          ('jane@example.com', 'Jane Doe', 'allowed', '2026-12-01T00:00:00.000Z', 'grandfathered',
            NULL, NULL, NULL, NULL),
          ('sales@example.org', '', 'pending', '2026-12-02T00:00:00.000Z', 'screened',
            'outreach', 'Sales pitch', 'claude', '2026-12-03T00:00:00.000Z')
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
        INSERT INTO senders (address, name, destination, destination_at)
        VALUES ('news@example.org', '', 'feed', '2026-12-04T00:00:00.000Z')
      `;
      return yield* sql`
        SELECT address, name, decision, decided_at, source, destination, suggestion_category,
          suggestion_reason FROM senders ORDER BY address
      `;
    }).pipe(Effect.provide(makeSqlLayer(file)));
    expect(rows).toEqual([
      {
        address: "jane@example.com",
        name: "Jane Doe",
        decision: "allowed",
        decided_at: "2026-12-01T00:00:00.000Z",
        source: "grandfathered",
        destination: null,
        suggestion_category: null,
        suggestion_reason: null,
      },
      {
        address: "news@example.org",
        name: "",
        decision: null,
        decided_at: null,
        source: null,
        destination: "feed",
        suggestion_category: null,
        suggestion_reason: null,
      },
      {
        address: "sales@example.org",
        name: "",
        decision: "pending",
        decided_at: "2026-12-02T00:00:00.000Z",
        source: "screened",
        destination: null,
        suggestion_category: "outreach",
        suggestion_reason: "Sales pitch",
      },
    ]);
  }),
);

it.effect("adds the Reply Later tables to an existing database", () =>
  Effect.gen(function* () {
    const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-sql-"));
    const file = NodePath.join(dir, "kinglet.sqlite");
    const before = Object.fromEntries(Object.entries(migrations).filter(([name]) => name < "0013"));
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO accounts (id, provider, preset, email, display_name, config_json,
          sync_status_json, created_at)
        VALUES ('a1', 'imap', 'custom', 'jane@example.com', 'Jane Doe', '{}', '{}',
          '2026-12-01T00:00:00.000Z')
      `;
      yield* sql`
        INSERT INTO senders (address, name, destination, destination_at)
        VALUES ('news@example.org', '', 'feed', '2026-12-04T00:00:00.000Z')
      `;
    }).pipe(
      Effect.provide(
        SqliteMigrator.layer({ loader: SqliteMigrator.fromRecord(before) }).pipe(
          Layer.provideMerge(SqliteClient.layer({ filename: file })),
        ),
      ),
    );
    const result = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO reply_later (id, account_id, subject, from_name, from_address, added_at)
        VALUES ('r1', 'a1', 'Lunch on Friday?', 'Bob Doe', 'bob@example.com',
          '2026-12-05T00:00:00.000Z')
      `;
      yield* sql`
        INSERT INTO reply_later_message_ids (entry_id, message_id_header)
        VALUES ('r1', '<lunch@example.com>')
      `;
      const senders = yield* sql`SELECT address, destination FROM senders`;
      yield* sql`DELETE FROM accounts WHERE id = 'a1'`;
      const left = yield* sql`SELECT count(*) AS n FROM reply_later_message_ids`;
      return { senders, left };
    }).pipe(Effect.provide(makeSqlLayer(file)));
    expect(result.senders).toEqual([{ address: "news@example.org", destination: "feed" }]);
    expect(result.left).toEqual([{ n: 0 }]);
  }),
);

it.effect(
  "adds sender notification preferences and watched conversations to an existing database",
  () =>
    Effect.gen(function* () {
      const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-sql-"));
      const file = NodePath.join(dir, "kinglet.sqlite");
      const before = Object.fromEntries(
        Object.entries(migrations).filter(([name]) => name < "0014"),
      );
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
        INSERT INTO accounts (id, provider, preset, email, display_name, config_json,
          sync_status_json, created_at)
        VALUES ('a1', 'imap', 'custom', 'jane@example.com', 'Jane Doe', '{}', '{}',
          '2026-12-01T00:00:00.000Z')
      `;
        yield* sql`
        INSERT INTO senders (address, name, decision, decided_at, source, destination,
          destination_at)
        VALUES ('news@example.org', 'Weekly News', 'allowed', '2026-12-02T00:00:00.000Z', 'user',
          'feed', '2026-12-03T00:00:00.000Z')
      `;
      }).pipe(
        Effect.provide(
          SqliteMigrator.layer({ loader: SqliteMigrator.fromRecord(before) }).pipe(
            Layer.provideMerge(SqliteClient.layer({ filename: file })),
          ),
        ),
      );
      const result = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const migrated = yield* sql`
        SELECT address, name, decision, destination, notify, notify_at FROM senders
      `;
        yield* sql`
        UPDATE senders SET notify = 'always', notify_at = '2026-12-05T00:00:00.000Z'
        WHERE address = 'news@example.org'
      `;
        yield* sql`
        INSERT INTO watched_conversations (id, account_id, subject, watched_at)
        VALUES ('w1', 'a1', 'Offsite plans', '2026-12-05T00:00:00.000Z')
      `;
        yield* sql`
        INSERT INTO watched_message_ids (conversation_id, message_id_header)
        VALUES ('w1', '<offsite@example.com>')
      `;
        const notify = yield* sql`SELECT notify, destination FROM senders`;
        yield* sql`DELETE FROM accounts WHERE id = 'a1'`;
        const left = yield* sql`
        SELECT (SELECT count(*) FROM watched_conversations) AS conversations,
          (SELECT count(*) FROM watched_message_ids) AS ids
      `;
        return { migrated, notify, left };
      }).pipe(Effect.provide(makeSqlLayer(file)));
      expect(result.migrated).toEqual([
        {
          address: "news@example.org",
          name: "Weekly News",
          decision: "allowed",
          destination: "feed",
          notify: null,
          notify_at: null,
        },
      ]);
      expect(result.notify).toEqual([{ notify: "always", destination: "feed" }]);
      expect(result.left).toEqual([{ conversations: 0, ids: 0 }]);
    }),
);

it.effect("backfills each account's last pass from its sync status", () =>
  Effect.gen(function* () {
    const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "kinglet-sql-"));
    const file = NodePath.join(dir, "kinglet.sqlite");
    const before = Object.fromEntries(Object.entries(migrations).filter(([name]) => name < "0024"));
    const statuses = {
      synced: { _tag: "idle", lastSyncedAt: "2026-12-01T08:00:00.000Z" },
      fresh: { _tag: "idle", lastSyncedAt: null },
      failing: {
        _tag: "error",
        message: "Could not reach the mail server",
        at: "2026-12-02T08:00:00.000Z",
      },
      revoked: {
        _tag: "error",
        message: "Sign in again",
        at: "2026-12-03T08:00:00.000Z",
        signInRequired: true,
      },
      busy: { _tag: "syncing" },
    };
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const [id, status] of Object.entries(statuses)) {
        yield* sql`
          INSERT INTO accounts (id, provider, preset, email, display_name, config_json,
            sync_status_json, created_at)
          VALUES (${id}, 'imap', 'custom', ${`${id}@example.com`}, 'Jane Doe', '{}',
            ${JSON.stringify(status)}, '2026-12-01T00:00:00.000Z')
        `;
      }
    }).pipe(
      Effect.provide(
        SqliteMigrator.layer({ loader: SqliteMigrator.fromRecord(before) }).pipe(
          Layer.provideMerge(SqliteClient.layer({ filename: file })),
        ),
      ),
    );
    const rows = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* sql<{
        readonly id: string;
        readonly last_synced_at: string | null;
        readonly last_pass_at: string | null;
        readonly last_error: string | null;
      }>`SELECT id, last_synced_at, last_pass_at, last_error FROM accounts ORDER BY id`;
    }).pipe(Effect.provide(makeSqlLayer(file)));
    expect(
      rows.map((row) => ({
        ...row,
        last_error: row.last_error === null ? null : JSON.parse(row.last_error),
      })),
    ).toEqual([
      { id: "busy", last_synced_at: null, last_pass_at: null, last_error: null },
      {
        id: "failing",
        last_synced_at: null,
        last_pass_at: "2026-12-02T08:00:00.000Z",
        last_error: {
          message: "Could not reach the mail server",
          at: "2026-12-02T08:00:00.000Z",
          reason: "failed",
        },
      },
      { id: "fresh", last_synced_at: null, last_pass_at: null, last_error: null },
      {
        id: "revoked",
        last_synced_at: null,
        last_pass_at: "2026-12-03T08:00:00.000Z",
        last_error: {
          message: "Sign in again",
          at: "2026-12-03T08:00:00.000Z",
          reason: "signInRequired",
        },
      },
      {
        id: "synced",
        last_synced_at: "2026-12-01T08:00:00.000Z",
        last_pass_at: "2026-12-01T08:00:00.000Z",
        last_error: null,
      },
    ]);
  }),
);
