import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";
import { ReplyHeaders, SendResult } from "./compose.ts";
import { FollowUpDays } from "./followUps.ts";
import { AccountId, DraftId, MessageId } from "./ids.ts";

export const DRAFT_LIMIT = 1000;
export const DRAFT_TEXT_MAX_BYTES = 256 * 1024;
export const DRAFT_FIELD_MAX = 10_000;
export const DRAFT_PREVIEW_LENGTH = 120;
export const DRAFT_UNCERTAIN_MESSAGE =
  "Kinglet stopped while sending this. Check Sent before sending it again.";

export const DraftContent = Schema.Struct({
  accountId: AccountId,
  to: Schema.String,
  cc: Schema.String,
  bcc: Schema.String,
  subject: Schema.String,
  text: Schema.String,
  replyToMessageId: Schema.NullOr(MessageId),
  replyHeaders: Schema.NullOr(ReplyHeaders),
  followUpDays: Schema.NullOr(FollowUpDays),
});
export type DraftContent = typeof DraftContent.Type;

export const DraftCopyReason = Schema.Literals(["changed", "sent", "discarded"]);
export type DraftCopyReason = typeof DraftCopyReason.Type;

export const DraftCopy = Schema.Struct({
  of: DraftId,
  reason: DraftCopyReason,
  on: Schema.String,
  at: IsoDateTime,
});
export type DraftCopy = typeof DraftCopy.Type;

export const SavedDraft = Schema.Struct({
  ...DraftContent.fields,
  id: DraftId,
  version: Schema.Int,
  updatedAt: IsoDateTime,
  updatedOn: Schema.String,
  copy: Schema.NullOr(DraftCopy),
  sendUncertain: Schema.Boolean,
});
export type SavedDraft = typeof SavedDraft.Type;

export const DraftSaved = Schema.Struct({
  id: DraftId,
  version: Schema.Int,
  updatedAt: IsoDateTime,
  copy: Schema.NullOr(DraftCopy),
});
export type DraftSaved = typeof DraftSaved.Type;

export const DraftMode = Schema.Literals(["new", "reply", "forward"]);
export type DraftMode = typeof DraftMode.Type;

export const DraftSummary = Schema.Struct({
  id: DraftId,
  version: Schema.Int,
  accountId: AccountId,
  to: Schema.String,
  subject: Schema.String,
  preview: Schema.String,
  mode: DraftMode,
  replyTo: Schema.NullOr(
    Schema.Struct({ messageId: MessageId, messageIdHeader: Schema.NullOr(Schema.String) }),
  ),
  updatedAt: IsoDateTime,
  updatedOn: Schema.String,
  copy: Schema.NullOr(DraftCopy),
  sendUncertain: Schema.Boolean,
});
export type DraftSummary = typeof DraftSummary.Type;

export const DraftSaveInput = Schema.Struct({
  id: DraftId,
  baseVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  content: DraftContent,
});
export type DraftSaveInput = typeof DraftSaveInput.Type;

export const DraftSendResult = Schema.Struct({ id: DraftId, result: SendResult });
export type DraftSendResult = typeof DraftSendResult.Type;

export class DraftError extends Schema.TaggedError<DraftError>()("DraftError", {
  reason: Schema.Literals(["tooMany", "tooLarge", "account"]),
  message: Schema.String,
}) {}

export class DraftSendError extends Schema.TaggedError<DraftSendError>()("DraftSendError", {
  reason: Schema.Literals([
    "noRecipients",
    "invalidAddress",
    "auth",
    "unreachable",
    "rejected",
    "notFound",
    "uncertain",
  ]),
  message: Schema.String,
  invalid: Schema.Array(Schema.String),
  saved: DraftSaved,
}) {}

const forwarded = /^-+ ?forwarded message ?-+$/i;
const wrote = /^on .+ wrote:$/i;

export const draftPreview = (text: string) => {
  const lines = text.split(/\r?\n/);
  const end = lines.findIndex(
    (line) => line.trimStart().startsWith(">") || forwarded.test(line.trim()),
  );
  const own = end === -1 ? lines : lines.slice(0, end);
  const last = own.findLastIndex((line) => line.trim() !== "");
  const kept = last !== -1 && wrote.test(own[last]!.trim()) ? own.slice(0, last) : own;
  return [...kept.join(" ").replace(/\s+/g, " ").trim()].slice(0, DRAFT_PREVIEW_LENGTH).join("");
};

export const draftMode = (content: Pick<DraftContent, "replyToMessageId" | "subject">): DraftMode =>
  content.replyToMessageId !== null
    ? "reply"
    : /^\s*(fwd?|fw)\s*:/i.test(content.subject)
      ? "forward"
      : "new";
