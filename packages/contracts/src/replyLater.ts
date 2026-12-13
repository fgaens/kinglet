import * as Schema from "effect/Schema";
import { AgentProviderKind } from "./agents.ts";
import { IsoDateTime } from "./baseSchemas.ts";
import { AccountId, MessageId } from "./ids.ts";
import { Address } from "./mail.ts";

export const ReplyLaterId = Schema.String.pipe(Schema.brand("ReplyLaterId"));
export type ReplyLaterId = typeof ReplyLaterId.Type;

export const ReplyDraftStatus = Schema.Literals(["pending", "ready", "failed"]);
export type ReplyDraftStatus = typeof ReplyDraftStatus.Type;

export const ReplyLaterDraft = Schema.Struct({
  status: ReplyDraftStatus,
  text: Schema.String,
  error: Schema.NullOr(Schema.String),
  provider: AgentProviderKind,
  updatedAt: IsoDateTime,
  stale: Schema.Boolean,
});
export type ReplyLaterDraft = typeof ReplyLaterDraft.Type;

export const ReplyLaterEntry = Schema.Struct({
  id: ReplyLaterId,
  accountId: AccountId,
  addedAt: IsoDateTime,
  messageId: MessageId,
  subject: Schema.String,
  from: Schema.Array(Address),
  date: IsoDateTime,
  snippet: Schema.String,
  unread: Schema.Boolean,
  messageIds: Schema.Array(MessageId),
  snoozedUntil: Schema.NullOr(IsoDateTime),
  draft: Schema.NullOr(ReplyLaterDraft),
});
export type ReplyLaterEntry = typeof ReplyLaterEntry.Type;

export const ReplyLaterIds = Schema.Array(ReplyLaterId).check(Schema.isMinLength(1));

export const ReplyLaterAddResult = Schema.Struct({
  added: Schema.Int,
  ids: Schema.Array(ReplyLaterId),
});
export type ReplyLaterAddResult = typeof ReplyLaterAddResult.Type;

export const ReplyDraftAllResult = Schema.Struct({ queued: Schema.Int });
export type ReplyDraftAllResult = typeof ReplyDraftAllResult.Type;

export class ReplyLaterError extends Schema.TaggedError<ReplyLaterError>()("ReplyLaterError", {
  reason: Schema.Literals(["notFound", "noMessageId", "unavailable"]),
  message: Schema.String,
}) {}

export const isWaiting = (entry: Pick<ReplyLaterEntry, "snoozedUntil">) =>
  entry.snoozedUntil === null;

export const findEntryFor = <E extends Pick<ReplyLaterEntry, "messageIds">>(
  entries: ReadonlyArray<E>,
  messageId: MessageId,
) => entries.find((entry) => entry.messageIds.includes(messageId)) ?? null;

export const draftProgress = (entries: ReadonlyArray<Pick<ReplyLaterEntry, "draft">>) => {
  let pending = 0;
  let ready = 0;
  let failed = 0;
  for (const entry of entries) {
    if (entry.draft?.status === "pending") pending++;
    else if (entry.draft?.status === "ready") ready++;
    else if (entry.draft?.status === "failed") failed++;
  }
  return { pending, ready, failed, total: entries.length };
};
