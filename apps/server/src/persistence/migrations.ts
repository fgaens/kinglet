import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export const migrations = {
  "0001_server_meta": Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      CREATE TABLE server_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )
    `;
  }),
};
