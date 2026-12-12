import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { ServerConfig } from "../config/ServerConfig.ts";
import { migrations } from "./migrations.ts";

const Pragmas = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA foreign_keys = ON`;
  }),
);

export const makeSqlLayer = (filename: string) =>
  Layer.mergeAll(
    SqliteMigrator.layer({ loader: SqliteMigrator.fromRecord(migrations) }),
    Pragmas,
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename })));

export const SqlLive = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return makeSqlLayer(config.databaseFile);
  }),
);
