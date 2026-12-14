import type {
  MessageListScope,
  MessageSummary,
  MessageTriage,
  TriageCategory,
} from "@kinglet/contracts";

export const visibleMessages = (
  messages: ReadonlyArray<MessageSummary>,
  scope: MessageListScope,
  filter: TriageCategory | null,
  triage: ReadonlyArray<MessageTriage>,
): ReadonlyArray<MessageSummary> => {
  if (scope._tag !== "allInboxes" || filter === null) return messages;
  const categories = new Map(triage.map((entry) => [entry.messageId as string, entry.category]));
  return messages.filter((message) => categories.get(message.id) === filter);
};
