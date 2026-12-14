import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";

export const UnsubscribeMethod = Schema.Literals(["oneClick", "mail", "link"]);
export type UnsubscribeMethod = typeof UnsubscribeMethod.Type;

export const UnsubscribeInfo = Schema.Struct({
  method: UnsubscribeMethod,
  target: Schema.String,
  requestedAt: Schema.NullOr(IsoDateTime),
});
export type UnsubscribeInfo = typeof UnsubscribeInfo.Type;

export const UnsubscribeResult = Schema.Struct({
  method: Schema.Literals(["oneClick", "mail"]),
  requestedAt: IsoDateTime,
});
export type UnsubscribeResult = typeof UnsubscribeResult.Type;

export class UnsubscribeError extends Schema.TaggedError<UnsubscribeError>()("UnsubscribeError", {
  reason: Schema.Literals(["unavailable", "openPage", "refused", "failed"]),
  message: Schema.String,
}) {}
