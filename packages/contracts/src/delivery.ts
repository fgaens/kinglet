import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";
import { MailboxId, MessageId } from "./ids.ts";

export const DeliveryHold = Schema.Literals([
  "noAgent",
  "usageLimit",
  "agentError",
  "approval",
  "busy",
]);
export type DeliveryHold = typeof DeliveryHold.Type;

export const PendingMode = Schema.Literals(["hide", "show"]);
export type PendingMode = typeof PendingMode.Type;

export const PendingDelivery = Schema.Struct({
  count: Schema.Int,
  until: Schema.NullOr(IsoDateTime),
  hold: Schema.NullOr(DeliveryHold),
  detail: Schema.optionalKey(Schema.String),
});
export type PendingDelivery = typeof PendingDelivery.Type;

export const SortingMessage = Schema.Struct({
  messageId: MessageId,
  hold: Schema.NullOr(DeliveryHold),
});
export type SortingMessage = typeof SortingMessage.Type;

export const MessageLocation = Schema.Union([
  Schema.TaggedStruct("found", { messageId: MessageId }),
  Schema.TaggedStruct("moved", {
    messageId: MessageId,
    mailboxId: MailboxId,
    mailboxName: Schema.String,
    by: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("gone", {}),
]);
export type MessageLocation = typeof MessageLocation.Type;

export const DeliveryWeek = Schema.Struct({
  arrivals: Schema.Int,
  waited: Schema.Int,
  byDeadline: Schema.Int,
  movedAfterAlert: Schema.Int,
  medianSeconds: Schema.NullOr(Schema.Number),
});
export type DeliveryWeek = typeof DeliveryWeek.Type;

export const DeliveryHealth = Schema.Struct({
  pending: Schema.Int,
  sorting: Schema.Int,
  lastProcessedAt: Schema.NullOr(IsoDateTime),
  week: DeliveryWeek,
});
export type DeliveryHealth = typeof DeliveryHealth.Type;
