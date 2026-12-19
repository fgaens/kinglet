import * as Schema from "effect/Schema";
import { AgentProviderKind } from "./agents.ts";
import { AccountId, MessageId, ThreadId } from "./ids.ts";

export const NewMailItem = Schema.Struct({
  messageId: MessageId,
  accountId: AccountId,
  from: Schema.String,
  subject: Schema.String,
  reason: Schema.NullOr(Schema.String),
});
export type NewMailItem = typeof NewMailItem.Type;

export const AttentionReason = Schema.Literals(["finished", "approval", "question", "failed"]);
export type AttentionReason = typeof AttentionReason.Type;

export const AppNotification = Schema.Union([
  Schema.TaggedStruct("NewMail", { messages: Schema.Array(NewMailItem) }),
  Schema.TaggedStruct("ThreadAttention", {
    threadId: ThreadId,
    title: Schema.String,
    provider: AgentProviderKind,
    reason: AttentionReason,
    message: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("AlertWithdrawn", { messageIds: Schema.Array(MessageId) }),
]);
export type AppNotification = typeof AppNotification.Type;

export type NotificationTarget =
  | { readonly _tag: "message"; readonly messageId: MessageId }
  | { readonly _tag: "inbox" }
  | { readonly _tag: "thread"; readonly threadId: ThreadId };

export interface NotificationContent {
  readonly tag: string;
  readonly title: string;
  readonly body: string;
  readonly target: NotificationTarget;
}

export const NEW_MAIL_INDIVIDUAL_LIMIT = 3;

const providerName = (provider: AgentProviderKind) => (provider === "claude" ? "Claude" : "Codex");

const attentionBody = (
  notification: Extract<AppNotification, { _tag: "ThreadAttention" }>,
): string => {
  const name = providerName(notification.provider);
  switch (notification.reason) {
    case "finished":
      return `${name} replied`;
    case "approval":
      return `${name} needs your approval`;
    case "question":
      return `${name} has a question`;
    case "failed":
      return notification.message === null
        ? `${name} failed`
        : `${name} failed: ${notification.message}`;
  }
};

export const notificationContent = (
  notification: AppNotification,
): ReadonlyArray<NotificationContent> => {
  switch (notification._tag) {
    case "NewMail": {
      const { messages } = notification;
      if (messages.length === 0) return [];
      if (messages.length > NEW_MAIL_INDIVIDUAL_LIMIT) {
        return [
          {
            tag: "new-mail",
            title: `${messages.length} new messages`,
            body: messages
              .slice(0, NEW_MAIL_INDIVIDUAL_LIMIT)
              .map((message) => message.from)
              .join(", "),
            target: { _tag: "inbox" },
          },
        ];
      }
      return messages.map((message) => ({
        tag: `message:${message.messageId}`,
        title: message.from,
        body: [message.subject === "" ? "(no subject)" : message.subject, message.reason]
          .filter((line) => line !== null && line !== "")
          .join("\n"),
        target: { _tag: "message", messageId: message.messageId },
      }));
    }
    case "ThreadAttention":
      return [
        {
          tag: `thread:${notification.threadId}`,
          title: notification.title,
          body: attentionBody(notification),
          target: { _tag: "thread", threadId: notification.threadId },
        },
      ];
    case "AlertWithdrawn":
      return [];
  }
};
