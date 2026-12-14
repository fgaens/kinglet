import {
  ACCESS_TOKEN_LIMIT,
  ACCESS_TOKEN_NAME_MAX,
  ACCESS_TOKEN_PREFIX,
  AgentAccessError,
  type AccessLevel,
  type AccessTokenCreated,
  type AccessTokenId,
  type AccessTokenInfo,
  type AccessTokenInput,
  type AgentAccess,
  type IsoDateTime,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";
import * as NodeCrypto from "node:crypto";
import { AgentMcp } from "./AgentMcp.ts";

export interface AccessGrant {
  readonly tokenId: AccessTokenId;
  readonly name: string;
  readonly level: AccessLevel;
}

interface Row {
  readonly id: string;
  readonly name: string;
  readonly level: string;
  readonly created_at: string;
  readonly last_used_at: string | null;
}

const LAST_USE_INTERVAL_MS = 60_000;

const toInfo = (row: Row): AccessTokenInfo => ({
  id: row.id as AccessTokenId,
  name: row.name,
  level: row.level as AccessLevel,
  createdAt: row.created_at as IsoDateTime,
  lastUsedAt: row.last_used_at as IsoDateTime | null,
});

const hash = (token: string) => NodeCrypto.createHash("sha256").update(token).digest("hex");

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const mcp = yield* AgentMcp;

  const rows = sql<Row>`
    SELECT id, name, level, created_at, last_used_at FROM access_tokens ORDER BY created_at, id
  `.pipe(Effect.orDie);

  const list: Effect.Effect<AgentAccess> = Effect.gen(function* () {
    const url = yield* mcp.url;
    return { url, tokens: (yield* rows).map(toInfo) };
  });

  const create = Effect.fn("AccessTokens.create")(function* (input: AccessTokenInput) {
    const name = input.name.trim();
    if (name === "" || name.length > ACCESS_TOKEN_NAME_MAX) {
      return yield* new AgentAccessError({
        reason: "invalidName",
        message: `Give the token a name of at most ${ACCESS_TOKEN_NAME_MAX} characters`,
      });
    }
    if ((yield* rows).length >= ACCESS_TOKEN_LIMIT) {
      return yield* new AgentAccessError({
        reason: "limit",
        message: `There are already ${ACCESS_TOKEN_LIMIT} tokens. Revoke one first.`,
      });
    }
    const token = `${ACCESS_TOKEN_PREFIX}${NodeCrypto.randomBytes(32).toString("base64url")}`;
    const info: AccessTokenInfo = {
      id: NodeCrypto.randomUUID() as AccessTokenId,
      name,
      level: input.level,
      createdAt: new Date().toISOString() as IsoDateTime,
      lastUsedAt: null,
    };
    yield* sql`INSERT INTO access_tokens ${sql.insert({
      id: info.id,
      name: info.name,
      level: info.level,
      token_hash: hash(token),
      created_at: info.createdAt,
      last_used_at: null,
    })}`.pipe(Effect.orDie);
    return { token, info } satisfies AccessTokenCreated;
  });

  const revoke = Effect.fn("AccessTokens.revoke")(function* (id: AccessTokenId) {
    yield* sql`DELETE FROM access_tokens WHERE id = ${id}`.pipe(Effect.orDie);
  });

  const verify = Effect.fn("AccessTokens.verify")(function* (token: string) {
    if (!token.startsWith(ACCESS_TOKEN_PREFIX)) return Option.none<AccessGrant>();
    const found = yield* sql<Row>`
      SELECT id, name, level, created_at, last_used_at FROM access_tokens
      WHERE token_hash = ${hash(token)}
    `.pipe(Effect.orDie);
    const row = found[0];
    if (row === undefined) return Option.none<AccessGrant>();
    const now = Date.now();
    if (row.last_used_at === null || now - Date.parse(row.last_used_at) >= LAST_USE_INTERVAL_MS) {
      yield* sql`
        UPDATE access_tokens SET last_used_at = ${new Date(now).toISOString()} WHERE id = ${row.id}
      `.pipe(Effect.orDie);
    }
    return Option.some<AccessGrant>({
      tokenId: row.id as AccessTokenId,
      name: row.name,
      level: row.level as AccessLevel,
    });
  });

  return { list, create, revoke, verify };
});

export class AccessTokens extends Context.Service<AccessTokens, Effect.Success<typeof make>>()(
  "kinglet/agents/AccessTokens",
) {
  static readonly layer = Layer.effect(AccessTokens, make);
}
