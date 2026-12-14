import * as Schema from "effect/Schema";
import { AgentProviderKind } from "./agents.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { SenderDestination } from "./destinations.ts";
import { MessageId } from "./ids.ts";

export const SenderDecision = Schema.Literals(["pending", "allowed", "denied"]);
export type SenderDecision = typeof SenderDecision.Type;

export const ScreeningDecision = Schema.Literals(["allowed", "denied"]);
export type ScreeningDecision = typeof ScreeningDecision.Type;

export const SenderCategory = Schema.Literals([
  "person",
  "newsletter",
  "transactional",
  "notification",
  "outreach",
]);
export type SenderCategory = typeof SenderCategory.Type;

export const SENDER_CATEGORIES: ReadonlyArray<SenderCategory> = SenderCategory.literals;

export const SENDER_CATEGORY_LABELS: Record<SenderCategory, string> = {
  person: "Person",
  newsletter: "Newsletter",
  transactional: "Receipt",
  notification: "Notification",
  outreach: "Cold outreach",
};

export const SenderSuggestion = Schema.Struct({
  category: SenderCategory,
  reason: Schema.String,
  provider: AgentProviderKind,
  suggestedAt: IsoDateTime,
});
export type SenderSuggestion = typeof SenderSuggestion.Type;

export const SenderSample = Schema.Struct({
  messageId: MessageId,
  subject: Schema.String,
  date: IsoDateTime,
});
export type SenderSample = typeof SenderSample.Type;

export const ScreenedSender = Schema.Struct({
  address: Schema.String,
  name: Schema.String,
  decision: SenderDecision,
  decidedAt: Schema.NullOr(IsoDateTime),
  destination: SenderDestination,
  suggestion: Schema.NullOr(SenderSuggestion),
  messageCount: Schema.Int,
  samples: Schema.Array(SenderSample),
  unsubscribeMessageId: Schema.NullOr(MessageId),
});
export type ScreenedSender = typeof ScreenedSender.Type;

export const ScreenerSummary = Schema.Struct({
  pending: Schema.Int,
  denied: Schema.Int,
  grandfathered: Schema.Int,
});
export type ScreenerSummary = typeof ScreenerSummary.Type;

export const ScreenerListInput = Schema.Struct({
  decision: Schema.Literals(["pending", "denied"]),
});
export type ScreenerListInput = typeof ScreenerListInput.Type;

export const ScreenerDecideInput = Schema.Struct({
  addresses: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  decision: ScreeningDecision,
  destination: Schema.optionalKey(SenderDestination),
});
export type ScreenerDecideInput = typeof ScreenerDecideInput.Type;

export const ScreenerSuggestInput = Schema.Struct({
  provider: AgentProviderKind,
});
export type ScreenerSuggestInput = typeof ScreenerSuggestInput.Type;

export const ScreenerSuggestResult = Schema.Struct({
  suggested: Schema.Int,
  remaining: Schema.Int,
});
export type ScreenerSuggestResult = typeof ScreenerSuggestResult.Type;

export class ScreenerError extends Schema.TaggedError<ScreenerError>()("ScreenerError", {
  reason: Schema.Literals([
    "disabled",
    "unavailable",
    "failed",
    "invalidAnswer",
    "invalidAddress",
    "mail",
  ]),
  message: Schema.String,
}) {}

export const normalizeSender = (address: string) => address.trim().toLowerCase();

export const SCREENED_OUT_FOLDER = "Screened Out";
