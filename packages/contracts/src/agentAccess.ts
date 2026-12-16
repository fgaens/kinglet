import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";

export const ACCESS_TOKEN_NAME_MAX = 60;
export const ACCESS_TOKEN_LIMIT = 20;
export const ACCESS_TOKEN_PREFIX = "kinglet_";

export const AccessLevel = Schema.Literals(["read", "triage", "cleanup"]);
export type AccessLevel = typeof AccessLevel.Type;

export const ACCESS_LEVEL_LABELS: Record<AccessLevel, string> = {
  read: "Read only",
  triage: "Triage",
  cleanup: "Clean up",
};

export const ACCESS_LEVEL_HINTS: Record<AccessLevel, string> = {
  read: "Search and read mail. Changes nothing.",
  triage:
    "Also mark, flag, archive and move mail except to Trash, screen senders and manage Reply later and Waiting. Never sends or deletes.",
  cleanup:
    "Also move mail to Trash and unsubscribe from mailing lists. Never sends mail or deletes it for good.",
};

export const AccessTokenId = Schema.String.pipe(Schema.brand("AccessTokenId"));
export type AccessTokenId = typeof AccessTokenId.Type;

export const AccessTokenInfo = Schema.Struct({
  id: AccessTokenId,
  name: Schema.String,
  level: AccessLevel,
  createdAt: IsoDateTime,
  lastUsedAt: Schema.NullOr(IsoDateTime),
});
export type AccessTokenInfo = typeof AccessTokenInfo.Type;

export const AgentAccess = Schema.Struct({
  url: Schema.NullOr(Schema.String),
  tokens: Schema.Array(AccessTokenInfo),
});
export type AgentAccess = typeof AgentAccess.Type;

export const AccessTokenInput = Schema.Struct({
  name: Schema.String,
  level: AccessLevel,
});
export type AccessTokenInput = typeof AccessTokenInput.Type;

export const AccessTokenCreated = Schema.Struct({
  token: Schema.String,
  info: AccessTokenInfo,
});
export type AccessTokenCreated = typeof AccessTokenCreated.Type;

export class AgentAccessError extends Schema.TaggedError<AgentAccessError>()("AgentAccessError", {
  reason: Schema.Literals(["invalidName", "limit"]),
  message: Schema.String,
}) {}

export const claudeAccessCommand = (url: string, token: string) =>
  `claude mcp add --transport http kinglet ${url} --header "Authorization: Bearer ${token}"`;

export const CODEX_ACCESS_ENV = "KINGLET_TOKEN";

export const codexAccessCommands = (url: string, token: string): ReadonlyArray<string> => [
  `export ${CODEX_ACCESS_ENV}=${token}`,
  `codex mcp add kinglet --url ${url} --bearer-token-env-var ${CODEX_ACCESS_ENV}`,
];
