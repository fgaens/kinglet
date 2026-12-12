import { RegistryContext, useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type IsoDateTime,
  formatAddressInput,
  emailSpeech,
  replyDraft,
  type AccountId,
  type MessageSummary,
  type MoveTarget,
  type ReplyMode,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useContext } from "react";
import {
  accountsAtom,
  composeAtom,
  deleteMessagesAtom,
  listLimitAtom,
  mailboxesAtom,
  messageDetailAtom,
  messageListAtom,
  messageListKey,
  moveMessagesAtom,
  muteAtom,
  mutedAtom,
  noticeAtom,
  scopeKey,
  selectedMessageIdAtom,
  selectedScopeAtom,
  setFlagsAtom,
  snoozeAtom,
  snoozeMenuOpenAtom,
  snoozesAtom,
  unmuteAtom,
  unsnoozeAtom,
} from "../state/mail.ts";
import { assistantOpenAtom } from "../state/agents.ts";
import { useSpeech } from "../lib/speech.ts";

const failureText = (cause: Cause.Cause<{ readonly message: string }>) => {
  const error = Cause.findErrorOption(cause);
  return error._tag === "Some" ? error.value.message : "Something went wrong";
};

export function useMessageActions() {
  const registry = useContext(RegistryContext);
  const scope = useAtomValue(selectedScopeAtom);
  const limit = useAtomValue(listLimitAtom(scopeKey(scope)));
  const list = AsyncResult.getOrElse(
    useAtomValue(messageListAtom(messageListKey(scope, limit))),
    () => null,
  );
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const mailboxes = AsyncResult.getOrElse(useAtomValue(mailboxesAtom), () => []);
  const [selectedId, setSelectedId] = useAtom(selectedMessageIdAtom);
  const setCompose = useAtomSet(composeAtom);
  const setNotice = useAtomSet(noticeAtom);
  const setAssistantOpen = useAtomSet(assistantOpenAtom);
  const setFlags = useAtomSet(setFlagsAtom, { mode: "promiseExit" });
  const move = useAtomSet(moveMessagesAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteMessagesAtom, { mode: "promiseExit" });
  const snoozeMessages = useAtomSet(snoozeAtom, { mode: "promiseExit" });
  const unsnoozeMessages = useAtomSet(unsnoozeAtom, { mode: "promiseExit" });
  const setSnoozeMenuOpen = useAtomSet(snoozeMenuOpenAtom);
  const snoozes = AsyncResult.getOrElse(useAtomValue(snoozesAtom), () => []);
  const muteConversation = useAtomSet(muteAtom, { mode: "promiseExit" });
  const unmuteConversation = useAtomSet(unmuteAtom, { mode: "promiseExit" });
  const mutedConversations = AsyncResult.getOrElse(useAtomValue(mutedAtom), () => []);

  const messages = list?.messages ?? [];
  const index = messages.findIndex((message) => message.id === selectedId);
  const current: MessageSummary | null = messages[index] ?? null;

  const notify = (text: string) => setNotice({ id: Date.now(), text });

  const step = (offset: number) => {
    if (messages.length === 0) return;
    const next = index === -1 ? 0 : Math.min(Math.max(index + offset, 0), messages.length - 1);
    const target = messages[next];
    if (target !== undefined) setSelectedId(target.id);
  };

  const neighbourOf = (message: MessageSummary) => {
    const at = messages.findIndex((entry) => entry.id === message.id);
    return messages[at + 1] ?? messages[at - 1] ?? null;
  };

  const removeFromView = async (
    run: () => Promise<Exit.Exit<void, { readonly message: string }>>,
  ) => {
    if (current === null) return;
    const neighbour = neighbourOf(current);
    const exit = await run();
    if (Exit.isFailure(exit)) {
      notify(failureText(exit.cause));
      return;
    }
    setSelectedId(neighbour?.id ?? null);
  };

  const moveTo = (target: MoveTarget) =>
    removeFromView(() => move({ payload: { messageIds: [current!.id], target } }));

  const archive = () => moveTo({ _tag: "role", role: "archive" });

  const trash = () => removeFromView(() => remove({ payload: { messageIds: [current!.id] } }));

  const snooze = (until: Date) =>
    removeFromView(() =>
      snoozeMessages({
        payload: { messageIds: [current!.id], until: until.toISOString() as IsoDateTime },
      }),
    );

  const unsnooze = async () => {
    if (current === null) return;
    const run = () => unsnoozeMessages({ payload: { messageIds: [current.id] } });
    if (scope._tag === "snoozed") return removeFromView(run);
    const exit = await run();
    if (Exit.isFailure(exit)) notify(failureText(exit.cause));
  };

  const muted =
    current === null
      ? null
      : (mutedConversations.find((entry) => entry.messageIds.includes(current.id)) ?? null);

  const toggleMute = async () => {
    if (current === null) return;
    if (muted === null) {
      await removeFromView(async () =>
        Exit.asVoid(
          await muteConversation({
            payload: { messageId: current.id },
            reactivityKeys: ["muted"],
          }),
        ),
      );
      return;
    }
    const exit = await unmuteConversation({
      payload: { id: muted.id },
      reactivityKeys: ["muted"],
    });
    if (Exit.isFailure(exit)) notify(failureText(exit.cause));
    else notify("Conversation unmuted");
  };

  const toggle = async (flag: "seen" | "flagged") => {
    if (current === null) return;
    const exit = await setFlags({
      payload: { messageIds: [current.id], flags: { [flag]: !current.flags[flag] } },
    });
    if (Exit.isFailure(exit)) notify(failureText(exit.cause));
  };

  const defaultAccount = (): AccountId | null => {
    if (current !== null) return current.accountId;
    if (scope._tag === "mailbox") {
      const mailbox = mailboxes.find((entry) => entry.id === scope.mailboxId);
      if (mailbox !== undefined) return mailbox.accountId;
    }
    return accounts[0]?.id ?? null;
  };

  const compose = () => {
    const accountId = defaultAccount();
    if (accountId === null) {
      notify("Add an account before writing mail");
      return;
    }
    setCompose({
      accountId,
      to: "",
      cc: "",
      bcc: "",
      subject: "",
      text: "",
      replyToMessageId: null,
    });
  };

  const speech = useSpeech();
  const readingKey = selectedId === null ? null : `message:${selectedId}`;

  const toggleReadAloud = () => {
    if (selectedId === null || readingKey === null) return;
    if (speech.speaking === readingKey) return speech.stop();
    const result = registry.get(messageDetailAtom(selectedId));
    if (!AsyncResult.isSuccess(result)) {
      notify("The message is still loading");
      return;
    }
    speech.speak(readingKey, emailSpeech(result.value));
  };

  const reply = (mode: ReplyMode) => {
    if (selectedId === null) return;
    const result = registry.get(messageDetailAtom(selectedId));
    if (!AsyncResult.isSuccess(result)) {
      notify("The message is still loading");
      return;
    }
    const detail = result.value;
    const account = accounts.find((entry) => entry.id === detail.summary.accountId);
    if (account === undefined) return;
    const draft = replyDraft(detail, mode, account.email);
    setCompose({
      accountId: account.id,
      to: formatAddressInput(draft.to),
      cc: formatAddressInput(draft.cc),
      bcc: "",
      subject: draft.subject,
      text: draft.text,
      replyToMessageId: mode === "forward" ? null : detail.summary.id,
    });
  };

  return {
    current,
    snoozedUntil: snoozes.find((entry) => entry.messageId === current?.id)?.until ?? null,
    snooze,
    unsnooze,
    muted: muted !== null,
    toggleMute,
    openSnooze: () => {
      if (current !== null) setSnoozeMenuOpen(true);
    },
    next: () => step(1),
    previous: () => step(-1),
    archive,
    trash,
    toggleFlag: () => toggle("flagged"),
    toggleRead: () => toggle("seen"),
    reply,
    compose,
    ask: () => setAssistantOpen(true),
    readingAloud: readingKey !== null && speech.speaking === readingKey,
    toggleReadAloud,
  };
}

export type MessageActions = ReturnType<typeof useMessageActions>;
