import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { ServerConfig } from "../config/ServerConfig.ts";
import { migrations } from "./migrations.ts";

export const makeSqlLayer = (filename: string) =>
  SqliteMigrator.layer({ loader: SqliteMigrator.fromRecord(migrations) }).pipe(
    Layer.provideMerge(SqliteClient.layer({ filename })),
  );

export const SqlLive = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return makeSqlLayer(config.databaseFile);
  }),
);
