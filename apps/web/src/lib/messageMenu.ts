import type {
  Mailbox,
  MailboxId,
  MailboxRole,
  MessageId,
  MessageSummary,
  ReplyLaterDraft,
} from "@kinglet/contracts";
import { folderLabel } from "./search.ts";

export const nextSelection = (
  list: ReadonlyArray<MessageSummary>,
  selected: MessageSummary | null,
  leaves: (entry: MessageSummary) => boolean,
): MessageId | null | undefined => {
  if (selected === null || !leaves(selected)) return undefined;
  const at = list.findIndex((entry) => entry.id === selected.id);
  const next =
    list.slice(at + 1).find((entry) => !leaves(entry)) ??
    list.slice(0, Math.max(at, 0)).findLast((entry) => !leaves(entry));
  return next?.id ?? null;
};

export const selectionAfter = (input: {
  readonly snapshot: ReadonlyArray<MessageSummary>;
  readonly selected: MessageSummary | null;
  readonly selectedIdBefore: MessageId | null;
  readonly selectedIdNow: MessageId | null;
  readonly leaves: (entry: MessageSummary) => boolean;
}): MessageId | null | undefined =>
  input.selectedIdNow !== input.selectedIdBefore
    ? undefined
    : nextSelection(input.snapshot, input.selected, input.leaves);

export const archiveRoleFor = (
  mailboxes: ReadonlyArray<Mailbox>,
  accountId: MessageSummary["accountId"],
): MailboxRole | null => {
  const own = mailboxes.filter((mailbox) => mailbox.accountId === accountId);
  if (own.some((mailbox) => mailbox.role === "archive")) return "archive";
  if (own.some((mailbox) => mailbox.role === "all")) return "all";
  return null;
};

export interface FolderChoice {
  readonly id: MailboxId;
  readonly label: string;
}

export const moveFolders = (
  mailboxes: ReadonlyArray<Mailbox>,
  message: Pick<MessageSummary, "accountId" | "mailboxId">,
): ReadonlyArray<FolderChoice> => {
  const own = mailboxes.filter(
    (mailbox) =>
      mailbox.accountId === message.accountId &&
      mailbox.id !== message.mailboxId &&
      mailbox.role !== "all" &&
      mailbox.role !== "flagged",
  );
  const labels = own.map(folderLabel);
  return own.map((mailbox, index) => {
    const label = labels[index]!;
    const shared = labels.filter((entry) => entry === label).length > 1;
    return { id: mailbox.id, label: shared ? mailbox.path : label };
  });
};

export type MenuItemId =
  | "reply"
  | "replyAll"
  | "forward"
  | "draftAi"
  | "discardDraft"
  | "toggleRead"
  | "toggleFlag"
  | "archive"
  | "snooze"
  | "unsnooze"
  | "replyLater"
  | "mute"
  | "watch"
  | "showInFolder"
  | "moveToFolder"
  | "junk"
  | "notJunk"
  | "moveSender"
  | "senderNotify"
  | "searchSender"
  | "copySender"
  | "delete";

export interface MenuItem {
  readonly id: MenuItemId;
  readonly label: string;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  readonly hint?: string;
  readonly submenu?: boolean;
  readonly danger?: boolean;
}

export interface MenuState {
  readonly message: MessageSummary;
  readonly folderRole: MailboxRole | null;
  readonly archiveRole: MailboxRole | null;
  readonly hasFolders: boolean;
  readonly snoozed: boolean;
  readonly inReplyLater: boolean;
  readonly draft: ReplyLaterDraft | null;
  readonly agentAvailable: boolean;
  readonly assistantAllowed?: boolean;
  readonly muted: boolean;
  readonly watched: boolean;
  readonly inSearch: boolean;
}

const draftItem = (state: MenuState): MenuItem => {
  if (state.draft?.status === "ready") return { id: "draftAi", label: "Open AI draft" };
  if (state.draft?.status === "pending")
    return { id: "draftAi", label: "Drafting…", disabled: true };
  if (!state.agentAvailable)
    return {
      id: "draftAi",
      label: "Draft reply with AI",
      disabled: true,
      hint: "Sign in to an agent to draft replies",
    };
  return { id: "draftAi", label: "Draft reply with AI" };
};

export const hasSender = (message: MessageSummary) =>
  (message.from[0]?.address.trim() ?? "") !== "";

export const messageMenu = (state: MenuState): ReadonlyArray<ReadonlyArray<MenuItem>> => {
  const { message } = state;
  const draftStatus = state.draft?.status;
  const reply: Array<MenuItem> = [
    { id: "reply", label: "Reply", shortcut: "r" },
    { id: "replyAll", label: "Reply all", shortcut: "a" },
    { id: "forward", label: "Forward", shortcut: "f" },
  ];
  if (state.assistantAllowed !== false || state.draft?.status === "ready")
    reply.push(draftItem(state));
  if (draftStatus === "ready" || draftStatus === "failed")
    reply.push({ id: "discardDraft", label: "Discard AI draft" });

  const flags: Array<MenuItem> = [
    { id: "toggleRead", label: message.flags.seen ? "Mark unread" : "Mark read", shortcut: "u" },
    { id: "toggleFlag", label: message.flags.flagged ? "Unflag" : "Flag", shortcut: "s" },
  ];

  const triage: Array<MenuItem> = [];
  if (state.folderRole === null || state.folderRole !== state.archiveRole)
    triage.push({ id: "archive", label: "Archive", shortcut: "e" });
  triage.push(
    state.snoozed
      ? { id: "unsnooze", label: "Unsnooze" }
      : { id: "snooze", label: "Snooze", shortcut: "b", submenu: true },
    {
      id: "replyLater",
      label: state.inReplyLater ? "Remove from Reply later" : "Add to Reply later",
      shortcut: "l",
    },
    {
      id: "mute",
      label: state.muted ? "Unmute conversation" : "Mute conversation",
      shortcut: "m",
    },
    {
      id: "watch",
      label: state.watched ? "Stop reply notifications" : "Notify me about replies",
    },
  );

  const move: Array<MenuItem> = [];
  if (state.inSearch) move.push({ id: "showInFolder", label: "Show in folder" });
  if (state.hasFolders) move.push({ id: "moveToFolder", label: "Move to folder", submenu: true });
  move.push(
    state.folderRole === "junk"
      ? { id: "notJunk", label: "Not junk" }
      : { id: "junk", label: "Mark as junk" },
  );

  const sender: Array<MenuItem> = hasSender(message)
    ? [
        { id: "moveSender", label: "Move sender to", shortcut: "d", submenu: true },
        { id: "senderNotify", label: "Notifications from sender", submenu: true },
        { id: "searchSender", label: "Search for sender" },
        { id: "copySender", label: "Copy sender address" },
      ]
    : [];

  const remove: MenuItem =
    state.folderRole === "trash"
      ? { id: "delete", label: "Delete permanently…", danger: true }
      : {
          id: "delete",
          label: "Delete",
          shortcut: "#",
          danger: true,
          ...(state.folderRole === null ? { disabled: true } : {}),
        };

  return [reply, flags, triage, move, sender, [remove]].filter((group) => group.length > 0);
};

export const isContextMenuKey = (event: Pick<KeyboardEvent, "key" | "shiftKey">) =>
  event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
