import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  type IsoDateTime,
  type SenderDestination,
  type SenderNotify,
  formatAddressInput,
  normalizeSender,
  emailSpeech,
  replyDraft,
  replyHeadersOf,
  signatureBlock,
  signedText,
  type AccountId,
  type MailboxId,
  type MessageDetail,
  type MessageId,
  type MessageSummary,
  type MoveTarget,
  type ReplyLaterEntry,
  type ReplyMode,
  type SavedDraft,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useContext } from "react";
import {
  accountsAtom,
  composeAtom,
  deleteMessagesAtom,
  draftsAtom,
  listLimitAtom,
  listViewAtom,
  mailboxesAtom,
  messageDetailAtom,
  messageListAtom,
  messageListKey,
  moveMessagesAtom,
  moveSenderMenuOpenAtom,
  muteAtom,
  mutedAtom,
  noticeAtom,
  peekMessageAtom,
  scopeKey,
  selectedDetailAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
  setFlagsAtom,
  showPendingAtom,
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
import { discardDraftAtom, draftReplyAtom, replyLaterKeys } from "../state/replyLater.ts";
import {
  customNotifyAtom,
  destinationChangeKeys,
  senderKeys,
  setDestinationAtom,
  setNotifyAtom,
} from "../state/senders.ts";
import { composeFor } from "../lib/focusReply.ts";
import { continuingNotice, findReplyDraft } from "../state/drafts.ts";
import { copyAddress, draftWithAi, openUnlessChanged } from "../lib/menuActions.ts";
import { archiveRoleFor, moveFolders, selectionAfter } from "../lib/messageMenu.ts";
import { useSpeech } from "../lib/speech.ts";
import { visibleMessages } from "../lib/visibleMessages.ts";
import { useAssistantAllowed } from "./useDevice.ts";
import { useOpenDraft } from "./useDrafts.ts";
import { useReplyLater } from "./useReplyLater.ts";
import { useSearch } from "./useSearch.ts";
import { useSelectScope } from "./useSelectScope.ts";
import { useDefaultProvider } from "./useStartThread.ts";

const failureText = (cause: Cause.Cause<{ readonly message: string }>) => {
  const error = Cause.findErrorOption(cause);
  return error._tag === "Some" ? error.value.message : "Something went wrong";
};

const LOADING_NOTICE_MS = 300;

export function useMessageActions(target?: MessageSummary) {
  const registry = useContext(RegistryContext);
  const scope = useAtomValue(selectedScopeAtom);
  const limit = useAtomValue(listLimitAtom(scopeKey(scope)));
  const showPending = useAtomValue(showPendingAtom(scopeKey(scope)));
  const list = AsyncResult.getOrElse(
    useAtomValue(messageListAtom(messageListKey(scope, limit, showPending ? "show" : "hide"))),
    () => null,
  );
  const accounts = AsyncResult.getOrElse(useAtomValue(accountsAtom), () => []);
  const mailboxes = AsyncResult.getOrElse(useAtomValue(mailboxesAtom), () => []);
  const selectedId = useAtomValue(selectedMessageIdAtom);
  const setSelectedId = useAtomSet(selectedMessageIdAtom);
  const setCompose = useAtomSet(composeAtom);
  const setNotice = useAtomSet(noticeAtom);
  const setAssistantOpen = useAtomSet(assistantOpenAtom);
  const setFlags = useAtomSet(setFlagsAtom, { mode: "promiseExit" });
  const move = useAtomSet(moveMessagesAtom, { mode: "promiseExit" });
  const remove = useAtomSet(deleteMessagesAtom, { mode: "promiseExit" });
  const peek = useAtomSet(peekMessageAtom, { mode: "promiseExit" });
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
  const draftReply = useAtomSet(draftReplyAtom, { mode: "promiseExit" });
  const discardDraft = useAtomSet(discardDraftAtom, { mode: "promiseExit" });
  const drafts = useOpenDraft();
  const provider = useDefaultProvider();
  const assistantAllowed = useAssistantAllowed();
  const replyLater = useReplyLater();
  const search = useSearch();
  const selectScope = useSelectScope();
  const triageList = AsyncResult.getOrElse(useAtomValue(triageAtom), () => []);
  const triageFilter = useAtomValue(triageFilterAtom);
  const selectedDetail = useAtomValue(selectedDetailAtom);

  const listView = useAtomValue(listViewAtom);
  const messages =
    listView === "messages"
      ? visibleMessages(list?.messages ?? [], scope, triageFilter, triageList)
      : [];
  const index = messages.findIndex((message) => message.id === selectedId);
  const opened =
    selectedDetail !== null && AsyncResult.isSuccess(selectedDetail)
      ? selectedDetail.value.summary
      : null;
  const selected: MessageSummary | null =
    messages[index] ?? (opened?.id === selectedId ? opened : null);
  const current: MessageSummary | null = target ?? selected;
  const subjectId = target?.id ?? selectedId;

  const notify = (text: string) => setNotice({ id: Date.now(), text });

  const step = (offset: number) => {
    if (messages.length === 0) return;
    const next = index === -1 ? 0 : Math.min(Math.max(index + offset, 0), messages.length - 1);
    const entry = messages[next];
    if (entry !== undefined) setSelectedId(entry.id);
  };

  const exitRun =
    (run: () => Promise<Exit.Exit<unknown, { readonly message: string }>>) => async () => {
      const exit = await run();
      if (Exit.isFailure(exit)) notify(failureText(exit.cause));
      return Exit.isSuccess(exit);
    };

  const removeFromView = async (
    run: () => Promise<boolean>,
    leaves: (entry: MessageSummary) => boolean = (entry) => entry.id === current?.id,
  ) => {
    if (current === null) return false;
    const snapshot = messages;
    const before = selected;
    const beforeId = selectedId;
    const done = await run();
    if (!done) return false;
    const next = selectionAfter({
      snapshot,
      selected: before,
      selectedIdBefore: beforeId,
      selectedIdNow: registry.get(selectedMessageIdAtom),
      leaves,
    });
    if (next !== undefined) setSelectedId(next);
    return true;
  };

  const moveTo = (moveTarget: MoveTarget) =>
    removeFromView(
      exitRun(() => move({ payload: { messageIds: [current!.id], target: moveTarget } })),
    );

  const archive = () => moveTo({ _tag: "role", role: "archive" });

  const trash = () =>
    removeFromView(exitRun(() => remove({ payload: { messageIds: [current!.id] } })));

  const snooze = (until: Date) =>
    removeFromView(
      exitRun(() =>
        snoozeMessages({
          payload: { messageIds: [current!.id], until: until.toISOString() as IsoDateTime },
        }),
      ),
    );

  const unsnooze = async () => {
    if (current === null) return;
    const run = exitRun(() => unsnoozeMessages({ payload: { messageIds: [current.id] } }));
    if (scope._tag === "snoozed") return removeFromView(run);
    await run();
  };

  const muted =
    current === null
      ? null
      : (mutedConversations.find((entry) => entry.messageIds.includes(current.id)) ?? null);

  const toggleMute = async () => {
    if (current === null) return;
    if (muted === null) {
      await removeFromView(
        exitRun(() =>
          muteConversation({ payload: { messageId: current.id }, reactivityKeys: ["muted"] }),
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
    else notify(watched === null ? "Watching replies" : "Stopped watching replies");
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
        ? `Set alerts to Always for ${label}`
        : next === "never"
          ? `Set alerts to Never for ${label}`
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
    const run = () => replyLater.removeEntries([replyLaterEntry.id]);
    if (scope._tag === "replyLater") await removeFromView(run);
    else await run();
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
    const run = exitRun(() =>
      setDestination({
        payload: { addresses: [sender.address], destination },
        reactivityKeys: destinationChangeKeys,
      }),
    );
    const address = normalizeSender(sender.address);
    const moved =
      currentDestination !== null && currentDestination !== destination
        ? await removeFromView(
            run,
            (entry) => normalizeSender(entry.from[0]?.address ?? "") === address,
          )
        : await run();
    if (moved) notify(`Moved ${label} to ${DESTINATION_LABELS[destination]}`);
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
  const readingKey = subjectId === null ? null : `message:${subjectId}`;

  const toggleReadAloud = () => {
    if (subjectId === null || readingKey === null) return;
    if (speech.speaking === readingKey) return speech.stop();
    const result = registry.get(messageDetailAtom(subjectId));
    if (!AsyncResult.isSuccess(result)) {
      notify("The message is still loading");
      return;
    }
    speech.speak(readingKey, emailSpeech(result.value));
  };

  const loadDetail = async (messageId: MessageId): Promise<MessageDetail | null> => {
    if (messageId === selectedId) {
      const result = registry.get(messageDetailAtom(messageId));
      if (AsyncResult.isSuccess(result)) return result.value;
      notify("The message is still loading");
      return null;
    }
    const slow = setTimeout(() => notify("Loading the message…"), LOADING_NOTICE_MS);
    const exit = await peek({ payload: { messageId, markSeen: false } });
    clearTimeout(slow);
    if (Exit.isFailure(exit)) {
      notify(failureText(exit.cause));
      return null;
    }
    return exit.value;
  };

  const openComposer = <A>(load: () => Promise<A | null>, build: (value: A) => void) => {
    const before = registry.get(composeAtom);
    return openUnlessChanged(load, () => registry.get(composeAtom) !== before, build);
  };

  const savedReplyTo = async (detail: MessageDetail): Promise<SavedDraft | null> => {
    const list = AsyncResult.getOrElse(registry.get(draftsAtom), () => []);
    const match = findReplyDraft(list, detail);
    if (match === null) return null;
    const exit = await drafts.load(match.id);
    return Exit.isSuccess(exit) ? exit.value : null;
  };

  const withDraft = async (messageId: MessageId) => {
    const detail = await loadDetail(messageId);
    if (detail === null) return null;
    return { detail, saved: await savedReplyTo(detail) };
  };

  const openReply = (detail: MessageDetail, mode: ReplyMode) => {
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
      ...(mode === "forward"
        ? { replyToMessageId: null }
        : { replyToMessageId: detail.summary.id, replyHeaders: replyHeadersOf(detail) }),
    });
  };

  const reply = (mode: ReplyMode) => {
    if (subjectId === null) return Promise.resolve(false);
    if (mode !== "forward")
      return openComposer(
        () => withDraft(subjectId),
        ({ detail, saved }) => {
          if (saved !== null) drafts.show(saved, continuingNotice(saved));
          else openReply(detail, mode);
        },
      );
    return openComposer(
      () => loadDetail(subjectId),
      (detail) => openReply(detail, mode),
    );
  };

  const openAiDraft = (entry: ReplyLaterEntry) =>
    openComposer(
      () => withDraft(entry.messageId),
      ({ detail, saved }) => {
        if (saved !== null) {
          drafts.show(saved, continuingNotice(saved));
          return;
        }
        const account = accounts.find((item) => item.id === detail.summary.accountId);
        if (account === undefined || entry.draft === null) return;
        setCompose(composeFor(detail, account, "reply", entry.draft.text));
        if (entry.draft.stale) notify("This draft was written before the newest message");
      },
    );

  const draftWithAgent = () => {
    if (current === null) return Promise.resolve();
    return draftWithAi({
      entry: replyLaterEntry,
      provider,
      add: () => replyLater.addMessages([current.id]),
      draft: async (id, agent) => {
        const exit = await draftReply({
          payload: { id, provider: agent },
          reactivityKeys: replyLaterKeys,
        });
        return Exit.isFailure(exit) ? failureText(exit.cause) : null;
      },
      openDraft: openAiDraft,
      notify,
    });
  };

  const discardAiDraft = async () => {
    if (replyLaterEntry === null) return;
    const exit = await discardDraft({
      payload: { id: replyLaterEntry.id },
      reactivityKeys: replyLaterKeys,
    });
    if (Exit.isFailure(exit)) notify(failureText(exit.cause));
  };

  const folderRole =
    current === null
      ? null
      : (mailboxes.find((mailbox) => mailbox.id === current.mailboxId)?.role ?? null);

  const copySender = () =>
    copyAddress(
      currentSender?.address.trim() ?? "",
      (text) => navigator.clipboard.writeText(text),
      notify,
    );

  return {
    current,
    snoozedUntil: snoozes.find((entry) => entry.messageId === current?.id)?.until ?? null,
    snooze,
    unsnooze,
    muted: muted !== null,
    toggleMute,
    inReplyLater: replyLaterEntry !== null,
    replyLaterDraft: replyLaterEntry?.draft ?? null,
    openAiDraft,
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
    moveToFolder: (mailboxId: MailboxId) => moveTo({ _tag: "mailbox", mailboxId }),
    markJunk: () => moveTo({ _tag: "role", role: "junk" }),
    notJunk: () => moveTo({ _tag: "role", role: "inbox" }),
    folderRole,
    archiveRole: current === null ? null : archiveRoleFor(mailboxes, current.accountId),
    folders: current === null ? [] : moveFolders(mailboxes, current),
    toggleFlag: () => toggle("flagged"),
    toggleRead: () => toggle("seen"),
    reply,
    agentAvailable: provider !== null,
    draftWithAgent,
    discardAiDraft,
    compose,
    searchSender: () => {
      const address = currentSender?.address.trim() ?? "";
      if (address !== "") search.searchFor(address);
    },
    copySender,
    showInFolder: () => {
      if (current !== null)
        selectScope({ _tag: "mailbox", mailboxId: current.mailboxId }, current.id);
    },
    ask: assistantAllowed ? () => setAssistantOpen(true) : null,
    readingAloud: readingKey !== null && speech.speaking === readingKey,
    toggleReadAloud,
  };
}

export type MessageActions = ReturnType<typeof useMessageActions>;
