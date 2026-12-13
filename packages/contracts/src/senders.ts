import * as Schema from "effect/Schema";
import { AgentProviderKind } from "./agents.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { SenderDestination } from "./destinations.ts";
import { MessageId } from "./ids.ts";
import { SenderDecision, SenderSuggestion } from "./screener.ts";

export const SenderNotify = Schema.Literals(["default", "always", "never"]);
export type SenderNotify = typeof SenderNotify.Type;

export const SENDER_NOTIFY_OPTIONS: ReadonlyArray<SenderNotify> = SenderNotify.literals;

export const SENDER_NOTIFY_LABELS: Record<SenderNotify, string> = {
  default: "Default",
  always: "Always",
  never: "Never",
};

export const SenderInfo = Schema.Struct({
  address: Schema.String,
  name: Schema.String,
  destination: SenderDestination,
  destinationChosen: Schema.Boolean,
  notify: SenderNotify,
  decision: Schema.NullOr(SenderDecision),
  suggestion: Schema.NullOr(SenderSuggestion),
  messageCount: Schema.Int,
  unread: Schema.Int,
  latestAt: Schema.NullOr(IsoDateTime),
});
export type SenderInfo = typeof SenderInfo.Type;

export const SenderListInput = Schema.Struct({
  query: Schema.optionalKey(Schema.String),
  destination: Schema.optionalKey(SenderDestination),
  proposals: Schema.optionalKey(Schema.Boolean),
  customNotify: Schema.optionalKey(Schema.Boolean),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
});
export type SenderListInput = typeof SenderListInput.Type;

export const SenderListResult = Schema.Struct({
  senders: Schema.Array(SenderInfo),
  total: Schema.Int,
});
export type SenderListResult = typeof SenderListResult.Type;

export const DestinationCount = Schema.Struct({
  senders: Schema.Int,
  unread: Schema.Int,
});
export type DestinationCount = typeof DestinationCount.Type;

export const DestinationSummary = Schema.Struct({
  imbox: DestinationCount,
  feed: DestinationCount,
  paperTrail: DestinationCount,
  proposals: Schema.Int,
  unsuggested: Schema.Int,
});
export type DestinationSummary = typeof DestinationSummary.Type;

export const SenderBundle = Schema.Struct({
  address: Schema.String,
  name: Schema.String,
  count: Schema.Int,
  unread: Schema.Int,
  latestMessageId: MessageId,
  latestSubject: Schema.String,
  latestAt: IsoDateTime,
});
export type SenderBundle = typeof SenderBundle.Type;

export const SetDestinationInput = Schema.Struct({
  addresses: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  destination: SenderDestination,
});
export type SetDestinationInput = typeof SetDestinationInput.Type;

export const SetNotifyInput = Schema.Struct({
  addresses: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  notify: SenderNotify,
});
export type SetNotifyInput = typeof SetNotifyInput.Type;

export const SenderSuggestInput = Schema.Struct({
  provider: AgentProviderKind,
});
export type SenderSuggestInput = typeof SenderSuggestInput.Type;

export const SenderSuggestResult = Schema.Struct({
  suggested: Schema.Int,
  remaining: Schema.Int,
});
export type SenderSuggestResult = typeof SenderSuggestResult.Type;

export class SenderError extends Schema.TaggedError<SenderError>()("SenderError", {
  reason: Schema.Literals(["invalidAddress", "unavailable", "failed", "invalidAnswer"]),
  message: Schema.String,
}) {}
