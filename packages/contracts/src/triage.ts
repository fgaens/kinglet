import * as Schema from "effect/Schema";
import { AgentProviderKind } from "./agents.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { MessageId } from "./ids.ts";

export const TriageCategory = Schema.Literals(["reply", "action", "read", "updates", "promotions"]);
export type TriageCategory = typeof TriageCategory.Type;

export const TRIAGE_CATEGORIES: ReadonlyArray<TriageCategory> = TriageCategory.literals;

export const TRIAGE_LABELS: Record<TriageCategory, string> = {
  reply: "Needs reply",
  action: "To do",
  read: "FYI",
  updates: "Updates",
  promotions: "Promotions",
};

export const MessageTriage = Schema.Struct({
  messageId: MessageId,
  category: TriageCategory,
  reason: Schema.String,
  provider: AgentProviderKind,
  triagedAt: IsoDateTime,
});
export type MessageTriage = typeof MessageTriage.Type;

export const TriageRunInput = Schema.Struct({
  provider: AgentProviderKind,
});
export type TriageRunInput = typeof TriageRunInput.Type;

export const TriageRunResult = Schema.Struct({
  triaged: Schema.Int,
  remaining: Schema.Int,
});
export type TriageRunResult = typeof TriageRunResult.Type;

export class TriageError extends Schema.TaggedError<TriageError>()("TriageError", {
  reason: Schema.Literals(["unavailable", "failed", "invalidAnswer"]),
  message: Schema.String,
}) {}
