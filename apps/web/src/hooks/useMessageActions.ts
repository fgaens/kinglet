import { RegistryContext, useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  type IsoDateTime,
  type SenderDestination,
  type SenderNotify,
  formatAddressInput,
  normalizeSender,
  emailSpeech,
  replyDraft,
  signatureBlock,
  signedText,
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
  moveSenderMenuOpenAtom,
  muteAtom,
  mutedAtom,
  noticeAtom,
  scopeKey,
  selectedDetailAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
  setFlagsAtom,
  snoozeAtom,
  snoozeMenuOpenAtom,
  snoozesAtom,
  triageAtom,
  triageFilterAtom,
  unmuteAtom,
  unsnoozeAtom,
  unwatchAtom,
  watchAtom,
  watchedAtom,
} from "../state/mail.ts";
import { assistantOpenAtom } from "../state/agents.ts";
import {
  customNotifyAtom,
  destinationChangeKeys,
  senderKeys,
  setDestinationAtom,
  setNotifyAtom,
} from "../state/senders.ts";
import { useSpeech } from "../lib/speech.ts";
import { visibleMessages } from "../lib/visibleMessages.ts";
import { useReplyLater } from "./useReplyLater.ts";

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
  const setMoveSenderMenuOpen = useAtomSet(moveSenderMenuOpenAtom);
  const setDestination = useAtomSet(setDestinationAtom, { mode: "promiseExit" });
  const watchConversation = useAtomSet(watchAtom, { mode: "promiseExit" });
  const unwatchConversation = useAtomSet(unwatchAtom, { mode: "promiseExit" });
  const watchedConversations = AsyncResult.getOrElse(useAtomValue(watchedAtom), () => []);
  const setNotify = useAtomSet(setNotifyAtom, { mode: "promiseExit" });
  const customNotify = AsyncResult.getOrElse(useAtomValue(customNotifyAtom), () => null);
  const replyLater = useReplyLater();
  const triageList = AsyncResult.getOrElse(useAtomValue(triageAtom), () => []);
  const triageFilter = useAtomValue(triageFilterAtom);
  const selectedDetail = useAtomValue(selectedDetailAtom);

  const messages = visibleMessages(list?.messages ?? [], scope, triageFilter, triageList);
  const index = messages.findIndex((message) => message.id === selectedId);
  const opened =
    selectedDetail !== null && AsyncResult.isSuccess(selectedDetail)
      ? selectedDetail.value.summary
      : null;
  const current: MessageSummary | null =
    messages[index] ?? (opened?.id === selectedId ? opened : null);

  const notify = (text: string) => setNotice({ id: Date.now(), text });

  const step = (offset: number) => {
    if (messages.length === 0) return;
    const next = index === -1 ? 0 : Math.min(Math.max(index + offset, 0), messages.length - 1);
    const target = messages[next];
    if (target !== undefined) setSelectedId(target.id);
  };

  const neighbourOf = (message: MessageSummary, leaves: (entry: MessageSummary) => boolean) => {
    const at = messages.findIndex((entry) => entry.id === message.id);
    return (
      messages.slice(at + 1).find((entry) => !leaves(entry)) ??
      messages.slice(0, Math.max(at, 0)).findLast((entry) => !leaves(entry)) ??
      null
    );
  };

  const removeFromView = async (
    run: () => Promise<Exit.Exit<void, { readonly message: string }>>,
    leaves: (entry: MessageSummary) => boolean = (entry) => entry.id === current?.id,
  ) => {
    if (current === null) return false;
    const neighbour = neighbourOf(current, leaves);
    const exit = await run();
    if (Exit.isFailure(exit)) {
      notify(failureText(exit.cause));
      return false;
    }
    setSelectedId(neighbour?.id ?? null);
    return true;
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

  const watched =
    current === null
      ? null
      : (watchedConversations.find((entry) => entry.messageIds.includes(current.id)) ?? null);

  const toggleWatch = async () => {
    if (current === null) return;
    const exit =
      watched === null
        ? Exit.asVoid(
            await watchConversation({
              payload: { messageId: current.id },
              reactivityKeys: ["watched"],
            }),
          )
        : await unwatchConversation({ payload: { id: watched.id }, reactivityKeys: ["watched"] });
    if (Exit.isFailure(exit)) notify(failureText(exit.cause));
    else
      notify(watched === null ? "You'll be notified about replies" : "No more reply notifications");
  };

  const currentSender = current?.from[0];
  const senderAddress = currentSender === undefined ? "" : normalizeSender(currentSender.address);
  const senderNotify: SenderNotify =
    customNotify?.senders.find((sender) => sender.address === senderAddress)?.notify ?? "default";

  const setSenderNotify = async (next: SenderNotify) => {
    if (currentSender === undefined || senderAddress === "") {
      notify("This message has no sender address");
      return;
    }
    const exit = await setNotify({
      payload: { addresses: [senderAddress], notify: next },
      reactivityKeys: senderKeys,
    });
    if (Exit.isFailure(exit)) {
      notify(failureText(exit.cause));
      return;
    }
    const label = currentSender.name.trim() === "" ? senderAddress : currentSender.name;
    notify(
      next === "always"
        ? `Always notifying about mail from ${label}`
        : next === "never"
          ? `No notifications for mail from ${label}`
          : `Mail from ${label} follows your notification settings`,
    );
  };

  const replyLaterEntry = current === null ? null : replyLater.entryFor(current.id);

  const toggleReplyLater = async () => {
    if (current === null) return;
    if (replyLaterEntry === null) {
      await replyLater.addMessages([current.id]);
      return;
    }
    const neighbour =
      scope._tag === "replyLater" ? neighbourOf(current, (entry) => entry.id === current.id) : null;
    const removed = await replyLater.removeEntries([replyLaterEntry.id]);
    if (removed && scope._tag === "replyLater") setSelectedId(neighbour?.id ?? null);
  };

  const currentDestination: SenderDestination | null =
    scope._tag === "allInboxes" ? "imbox" : scope._tag === "destination" ? scope.destination : null;

  const moveSender = async (destination: SenderDestination) => {
    const sender = current?.from[0];
    if (current === null || sender === undefined || sender.address.trim() === "") {
      notify("This message has no sender address");
      return;
    }
    const label = sender.name.trim() === "" ? sender.address : sender.name;
    const run = async () =>
      Exit.asVoid(
        await setDestination({
          payload: { addresses: [sender.address], destination },
          reactivityKeys: destinationChangeKeys,
        }),
      );
    const address = normalizeSender(sender.address);
    if (currentDestination !== null && currentDestination !== destination) {
      const moved = await removeFromView(
        run,
        (entry) => normalizeSender(entry.from[0]?.address ?? "") === address,
      );
      if (!moved) return;
    } else {
      const exit = await run();
      if (Exit.isFailure(exit)) {
        notify(failureText(exit.cause));
        return;
      }
    }
    notify(`Moved ${label} to ${DESTINATION_LABELS[destination]}`);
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
      text: signatureBlock(accounts.find((entry) => entry.id === accountId)?.signature ?? ""),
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
      text: signedText("", account.signature, draft.text),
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
    inReplyLater: replyLaterEntry !== null,
    toggleReplyLater,
    focusReply: replyLater.focus,
    openSnooze: () => {
      if (current !== null) setSnoozeMenuOpen(true);
    },
    watched: watched !== null,
    toggleWatch,
    senderNotify,
    setSenderNotify,
    currentDestination,
    moveSender,
    openMoveSender: () => {
      if (current !== null) setMoveSenderMenuOpen(true);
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
