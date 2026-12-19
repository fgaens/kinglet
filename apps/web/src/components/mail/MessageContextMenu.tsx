import { ContextMenu } from "@base-ui/react/context-menu";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  SENDER_DESTINATIONS,
  SENDER_NOTIFY_LABELS,
  SENDER_NOTIFY_OPTIONS,
  snoozeOptions,
  type MessageSummary,
} from "@kinglet/contracts";
import { Check, ChevronRight } from "lucide-react";
import {
  useRef,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { useMessageActions, type MessageActions } from "../../hooks/useMessageActions.ts";
import { useNow } from "../../hooks/useNow.ts";
import {
  isContextMenuKey,
  messageMenu,
  type MenuItem,
  type MenuItemId,
} from "../../lib/messageMenu.ts";
import { pendingDeleteAtom } from "../../state/mail.ts";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { destinationIcons } from "./MoveSenderMenu.tsx";
import { notifyOptionHints } from "./NotifyMenu.tsx";
import { optionTime } from "./SnoozeMenu.tsx";

const popupClass =
  "flex max-h-[var(--available-height)] min-w-56 flex-col overflow-y-auto rounded-md border border-border bg-surface-raised p-1 text-sm shadow-lg outline-none";
const itemClass =
  "flex cursor-default items-center gap-3 rounded px-2 py-1.5 text-left outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface";

const ENABLED_ITEM = '[role^="menuitem"]:not([aria-disabled="true"]):not([data-disabled])';

export interface MessageMenuProps {
  readonly message: MessageSummary;
  readonly inSearch: boolean;
  readonly onOpenMessage: (() => void) | undefined;
}

function Shortcut(props: { readonly keys: string | undefined }) {
  if (props.keys === undefined) return null;
  return <kbd className="ml-auto font-sans text-xs text-muted">{props.keys}</kbd>;
}

function Submenu(props: { readonly item: MenuItem; readonly children: ReactNode }) {
  return (
    <ContextMenu.SubmenuRoot>
      <ContextMenu.SubmenuTrigger className={itemClass} disabled={props.item.disabled}>
        <span className="flex-1">{props.item.label}</span>
        <Shortcut keys={props.item.shortcut} />
        <ChevronRight className="size-3.5 text-muted" />
      </ContextMenu.SubmenuTrigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50 outline-none" sideOffset={4}>
          <ContextMenu.Popup className={popupClass}>{props.children}</ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.SubmenuRoot>
  );
}

export const menuGroupsFor = (actions: MessageActions, inSearch: boolean) =>
  actions.current === null
    ? []
    : messageMenu({
        message: actions.current,
        folderRole: actions.folderRole,
        archiveRole: actions.archiveRole,
        hasFolders: actions.folders.length > 0,
        snoozed: actions.snoozedUntil !== null,
        inReplyLater: actions.inReplyLater,
        draft: actions.replyLaterDraft,
        agentAvailable: actions.agentAvailable,
        assistantAllowed: actions.ask !== null,
        muted: actions.muted,
        watched: actions.watched,
        inSearch,
      });

export const menuRunners = (
  actions: MessageActions,
  message: MessageSummary,
  onOpenMessage: (() => void) | undefined,
  onDeletePermanently: (message: MessageSummary) => void,
): Record<MenuItemId, (() => unknown) | null> => ({
  reply: () => actions.reply("reply"),
  replyAll: () => actions.reply("replyAll"),
  forward: () => actions.reply("forward"),
  draftAi: actions.draftWithAgent,
  discardDraft: actions.discardAiDraft,
  toggleRead: actions.toggleRead,
  toggleFlag: actions.toggleFlag,
  archive: actions.archive,
  snooze: null,
  unsnooze: actions.unsnooze,
  replyLater: actions.toggleReplyLater,
  mute: actions.toggleMute,
  watch: actions.toggleWatch,
  showInFolder: () => {
    actions.showInFolder();
    onOpenMessage?.();
  },
  moveToFolder: null,
  junk: actions.markJunk,
  notJunk: actions.notJunk,
  moveSender: null,
  senderNotify: null,
  searchSender: actions.searchSender,
  copySender: actions.copySender,
  delete: actions.folderRole === "trash" ? () => onDeletePermanently(message) : actions.trash,
});

export function MessageMenuContent(props: {
  readonly actions: MessageActions;
  readonly inSearch: boolean;
  readonly now: Date;
  readonly onOpenMessage: (() => void) | undefined;
  readonly onDeletePermanently: (message: MessageSummary) => void;
}) {
  const { actions } = props;
  const message = actions.current;
  if (message === null) return null;
  const groups = menuGroupsFor(actions, props.inSearch);
  const run = menuRunners(actions, message, props.onOpenMessage, props.onDeletePermanently);

  const submenu = (item: MenuItem) => {
    switch (item.id) {
      case "snooze":
        return snoozeOptions(props.now).map((option) => (
          <ContextMenu.Item
            key={option.id}
            className={itemClass}
            onClick={() => void actions.snooze(option.until)}
          >
            <span className="flex-1">{option.label}</span>
            <span className="text-xs text-muted">{optionTime(option.until, props.now)}</span>
          </ContextMenu.Item>
        ));
      case "moveToFolder":
        return actions.folders.map((folder) => (
          <ContextMenu.Item
            key={folder.id}
            className={itemClass}
            onClick={() => void actions.moveToFolder(folder.id)}
          >
            {folder.label}
          </ContextMenu.Item>
        ));
      case "moveSender":
        return SENDER_DESTINATIONS.map((destination) => {
          const Icon = destinationIcons[destination];
          return (
            <ContextMenu.Item
              key={destination}
              className={itemClass}
              onClick={() => void actions.moveSender(destination)}
            >
              <Icon className="size-4 text-muted" />
              <span className="flex-1">{DESTINATION_LABELS[destination]}</span>
              {actions.currentDestination === destination ? (
                <Check className="size-3.5 text-accent" aria-label="Current" />
              ) : null}
            </ContextMenu.Item>
          );
        });
      case "senderNotify":
        return SENDER_NOTIFY_OPTIONS.map((option) => (
          <ContextMenu.Item
            key={option}
            className={`${itemClass} items-start`}
            onClick={() => void actions.setSenderNotify(option)}
          >
            <span className="flex size-4 shrink-0 items-center justify-center pt-0.5">
              {actions.senderNotify === option ? <Check className="size-3.5 text-accent" /> : null}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span>{SENDER_NOTIFY_LABELS[option]}</span>
              <span className="text-xs text-muted">{notifyOptionHints[option]}</span>
            </span>
          </ContextMenu.Item>
        ));
      default:
        return null;
    }
  };

  return groups.map((group, index) => (
    <div key={group[0]!.id} role="group" className="flex flex-col">
      {index === 0 ? null : <ContextMenu.Separator className="my-1 h-px bg-border" />}
      {group.map((item) =>
        item.submenu === true ? (
          <Submenu key={item.id} item={item}>
            {submenu(item)}
          </Submenu>
        ) : (
          <ContextMenu.Item
            key={item.id}
            className={`${itemClass} ${item.danger === true ? "text-danger" : ""}`}
            disabled={item.disabled}
            title={item.hint}
            onClick={() => void run[item.id]?.()}
          >
            <span className="flex flex-1 flex-col">
              <span>{item.label}</span>
              {item.hint === undefined ? null : (
                <span className="text-xs text-muted">{item.hint}</span>
              )}
            </span>
            <Shortcut keys={item.shortcut} />
          </ContextMenu.Item>
        ),
      )}
    </div>
  ));
}

export function MessageMenu(props: MessageMenuProps) {
  const actions = useMessageActions(props.message);
  const now = useNow(60_000);
  const setPendingDelete = useAtomSet(pendingDeleteAtom);
  return (
    <MessageMenuContent
      actions={actions}
      inSearch={props.inSearch}
      now={now}
      onOpenMessage={props.onOpenMessage}
      onDeletePermanently={setPendingDelete}
    />
  );
}

export function MessageContextMenu(props: {
  readonly message: MessageSummary;
  readonly inSearch?: boolean;
  readonly onOpenMessage?: () => void;
  readonly focusRef: RefObject<HTMLElement | null>;
  readonly render: ReactElement;
  readonly children: ReactNode;
  readonly menu?: (props: MessageMenuProps) => ReactNode;
}) {
  const trigger = useRef<HTMLElement | null>(null);
  const keyboard = useRef(false);
  const Menu = props.menu ?? MessageMenu;

  const openWithKeyboard = (event: KeyboardEvent) => {
    if (!isContextMenuKey(event)) return;
    const element = trigger.current;
    if (element === null) return;
    event.preventDefault();
    keyboard.current = true;
    const rect = element.getBoundingClientRect();
    element.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + 16,
        clientY: rect.bottom,
      }),
    );
  };

  const focusFirst = (popup: HTMLElement | null) => {
    if (popup === null || !keyboard.current) return;
    keyboard.current = false;
    setTimeout(() => popup.querySelector<HTMLElement>(ENABLED_ITEM)?.focus(), 0);
  };

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        ref={(node: HTMLElement | null) => {
          trigger.current = node;
        }}
        render={props.render}
        onKeyDown={openWithKeyboard}
      >
        {props.children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50 outline-none">
          <ContextMenu.Popup
            ref={focusFirst}
            aria-label="Message actions"
            className={popupClass}
            finalFocus={props.focusRef}
          >
            <Menu
              message={props.message}
              inSearch={props.inSearch ?? false}
              onOpenMessage={props.onOpenMessage}
            />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

function DeleteConfirm(props: { readonly message: MessageSummary }) {
  const actions = useMessageActions(props.message);
  const setPending = useAtomSet(pendingDeleteAtom);
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) setPending(null);
      }}
      title="Delete permanently?"
      description={`"${props.message.subject || "(no subject)"}" is removed from the Trash and cannot be restored.`}
      confirmLabel="Delete permanently"
      onConfirm={async () => ((await actions.trash()) ? null : "The message could not be deleted")}
    />
  );
}

export function MessageMenuHost() {
  const pending = useAtomValue(pendingDeleteAtom);
  return pending === null ? null : <DeleteConfirm key={pending.id} message={pending} />;
}
