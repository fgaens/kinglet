import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";
import { AccountId } from "./ids.ts";
import { Address } from "./mail.ts";

export const FollowUpId = Schema.String.pipe(Schema.brand("FollowUpId"));
export type FollowUpId = typeof FollowUpId.Type;

export const FollowUpDays = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 }));

export const FOLLOW_UP_CHOICES: ReadonlyArray<{ readonly days: number; readonly label: string }> = [
  { days: 1, label: "Tomorrow" },
  { days: 3, label: "In 3 days" },
  { days: 7, label: "In a week" },
];

export const FollowUp = Schema.Struct({
  id: FollowUpId,
  accountId: AccountId,
  subject: Schema.String,
  to: Schema.Array(Address),
  sentAt: IsoDateTime,
  remindAt: IsoDateTime,
  due: Schema.Boolean,
});
export type FollowUp = typeof FollowUp.Type;

export class FollowUpError extends Schema.TaggedError<FollowUpError>()("FollowUpError", {
  reason: Schema.Literals(["notFound"]),
  message: Schema.String,
}) {}
