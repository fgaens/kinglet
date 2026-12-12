import { it } from "@effect/vitest";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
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
