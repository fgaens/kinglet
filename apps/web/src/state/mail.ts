import type {
  AccountId,
  MailEvent,
  MessageId,
  MessageListScope,
  TriageCategory,
} from "@nai/contracts";
import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { NaiClient } from "../rpc/client.ts";

export const scopeKey = (scope: MessageListScope) =>
  scope._tag === "mailbox" ? `messages:${scope.mailboxId}` : `messages:${scope._tag}`;

export const accountsAtom = NaiClient.query("accounts.list", undefined, {
  reactivityKeys: ["accounts"],
});

export const mailboxesAtom = NaiClient.query("mailboxes.list", undefined, {
  reactivityKeys: ["mailboxes"],
});

export const selectedScopeAtom = Atom.make<MessageListScope>({ _tag: "allInboxes" }).pipe(
  Atom.keepAlive,
);

export const selectedMessageIdAtom = Atom.make<MessageId | null>(null).pipe(Atom.keepAlive);

export const listLimitAtom = Atom.family((_key: string) => Atom.make(100));

export const messageListAtom = Atom.family((key: string) => {
  const [scopeJson, limit] = key.split("|");
  const scope = JSON.parse(scopeJson ?? "{}") as MessageListScope;
  return NaiClient.query(
    "messages.list",
    { scope, limit: Number(limit) },
    { reactivityKeys: [scopeKey(scope)] },
  );
});

export const messageListKey = (scope: MessageListScope, limit: number) =>
  `${JSON.stringify(scope)}|${limit}`;

export const messageDetailAtom = Atom.family((messageId: MessageId) =>
  NaiClient.query("messages.get", { messageId }, { reactivityKeys: [`message:${messageId}`] }),
);

const keysFor = (event: MailEvent): ReadonlyArray<string> => {
  switch (event._tag) {
    case "AccountsChanged":
      return ["accounts"];
    case "MailboxesChanged":
      return ["mailboxes"];
    case "MessagesChanged":
      return [
        ...event.mailboxIds.map((id) => `messages:${id}`),
        "messages:allInboxes",
        "messages:snoozed",
        "snoozes",
        "muted",
        "triage",
      ];
    case "TriageChanged":
      return ["triage"];
    case "FollowUpsChanged":
      return ["followUps"];
  }
};

export const mailEventsAtom = NaiClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* NaiClient;
      yield* client("mail.events", undefined).pipe(
        Stream.runForEach((event) => Reactivity.invalidate(keysFor(event))),
        Effect.retry({ times: Number.POSITIVE_INFINITY }),
      );
    }),
  )
  .pipe(Atom.keepAlive);

export const openMailboxAtom = NaiClient.mutation("mailboxes.open");
export const loadOlderAtom = NaiClient.mutation("messages.loadOlder");
export const addAccountAtom = NaiClient.mutation("accounts.addImap");
export const removeAccountAtom = NaiClient.mutation("accounts.remove");
export const syncNowAtom = NaiClient.mutation("accounts.syncNow");
export const sendMailAtom = NaiClient.mutation("mail.send");
export const setFlagsAtom = NaiClient.mutation("messages.setFlags");
export const moveMessagesAtom = NaiClient.mutation("messages.move");
export const deleteMessagesAtom = NaiClient.mutation("messages.delete");

export interface ComposeState {
  readonly accountId: AccountId;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly text: string;
  readonly replyToMessageId: MessageId | null;
}

export const composeAtom = Atom.make<ComposeState | null>(null).pipe(Atom.keepAlive);

export const noticeAtom = Atom.make<{ readonly id: number; readonly text: string } | null>(
  null,
).pipe(Atom.keepAlive);

export const triageAtom = NaiClient.query("triage.list", undefined, {
  reactivityKeys: ["triage"],
});

export const runTriageAtom = NaiClient.mutation("triage.run");

export const triageFilterAtom = Atom.make<TriageCategory | null>(null).pipe(Atom.keepAlive);

export const snoozesAtom = NaiClient.query("snooze.list", undefined, {
  reactivityKeys: ["snoozes"],
});

export const snoozeAtom = NaiClient.mutation("messages.snooze");
export const unsnoozeAtom = NaiClient.mutation("messages.unsnooze");
export const snoozeMenuOpenAtom = Atom.make(false).pipe(Atom.keepAlive);

export const followUpsAtom = NaiClient.query("followUps.list", undefined, {
  reactivityKeys: ["followUps"],
});

export const dismissFollowUpAtom = NaiClient.mutation("followUps.dismiss");

export const listViewAtom = Atom.make<"messages" | "followUps">("messages").pipe(Atom.keepAlive);

export const mutedAtom = NaiClient.query("conversations.muted", undefined, {
  reactivityKeys: ["muted"],
});

export const muteAtom = NaiClient.mutation("conversations.mute");
export const unmuteAtom = NaiClient.mutation("conversations.unmute");
