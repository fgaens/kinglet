import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";
import { AccountId, MessageId } from "./ids.ts";

export const ConversationId = Schema.String.pipe(Schema.brand("ConversationId"));
export type ConversationId = typeof ConversationId.Type;

export const MutedConversation = Schema.Struct({
  id: ConversationId,
  accountId: AccountId,
  subject: Schema.String,
  mutedAt: IsoDateTime,
  messageIds: Schema.Array(MessageId),
});
export type MutedConversation = typeof MutedConversation.Type;

export const WatchedConversation = Schema.Struct({
  id: ConversationId,
  accountId: AccountId,
  subject: Schema.String,
  watchedAt: IsoDateTime,
  messageIds: Schema.Array(MessageId),
});
export type WatchedConversation = typeof WatchedConversation.Type;
