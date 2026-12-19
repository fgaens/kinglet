import { Drawer } from "@base-ui/react/drawer";
import { useAtomSet } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  SENDER_DESTINATIONS,
  SENDER_NOTIFY_LABELS,
  SENDER_NOTIFY_OPTIONS,
  snoozeOptions,
  type MessageSummary,
} from "@kinglet/contracts";
import { Check, ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { useMessageActions, type MessageActions } from "../../hooks/useMessageActions.ts";
import { useNow } from "../../hooks/useNow.ts";
import type { MenuItem, MenuItemId } from "../../lib/messageMenu.ts";
import { pendingDeleteAtom } from "../../state/mail.ts";
import { menuGroupsFor, menuRunners } from "./MessageContextMenu.tsx";
import { destinationIcons } from "./MoveSenderMenu.tsx";
import { notifyOptionHints } from "./NotifyMenu.tsx";
import { optionTime } from "./SnoozeMenu.tsx";

export interface SheetExtra {
  readonly id: string;
  readonly label: string;
  readonly run: () => unknown;
}

interface SheetOption {
  readonly key: string;
  readonly label: string;
  readonly detail?: string;
  readonly hint?: string;
  readonly icon?: LucideIcon;
  readonly checked?: boolean;
  readonly run: () => unknown;
}

export interface MessageSheetProps {
  readonly message: MessageSummary;
  readonly inSearch: boolean;
  readonly onOpenMessage: (() => void) | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

const worksOffline: ReadonlySet<MenuItemId> = new Set([
  "reply",
  "replyAll",
  "forward",
  "showInFolder",
  "searchSender",
  "copySender",
]);

const itemClass =
  "flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-base outline-none select-none active:bg-surface focus-visible:bg-surface disabled:opacity-50";

const submenuOptions = (
  item: MenuItem,
  actions: MessageActions,
  now: Date,
): ReadonlyArray<SheetOption> => {
  switch (item.id) {
    case "snooze":
      return snoozeOptions(now).map((option) => ({
        key: option.id,
        label: option.label,
        detail: optionTime(option.until, now),
        run: () => actions.snooze(option.until),
      }));
    case "moveToFolder":
      return actions.folders.map((folder) => ({
        key: folder.id,
        label: folder.label,
        run: () => actions.moveToFolder(folder.id),
      }));
    case "moveSender":
      return SENDER_DESTINATIONS.map((destination) => ({
        key: destination,
        label: DESTINATION_LABELS[destination],
        icon: destinationIcons[destination],
        checked: actions.currentDestination === destination,
        run: () => actions.moveSender(destination),
      }));
    case "senderNotify":
      return SENDER_NOTIFY_OPTIONS.map((option) => ({
        key: option,
        label: SENDER_NOTIFY_LABELS[option],
        hint: notifyOptionHints[option],
        checked: actions.senderNotify === option,
        run: () => actions.setSenderNotify(option),
      }));
    default:
      return [];
  }
};

function SheetButton(props: {
  readonly disabled?: boolean | undefined;
  readonly danger?: boolean | undefined;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      className={`${itemClass} ${props.danger === true ? "text-danger" : ""}`}
    >
      {props.children}
    </button>
  );
}

export function ActionSheet(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly actions: MessageActions;
  readonly inSearch: boolean;
  readonly now: Date;
  readonly onOpenMessage: (() => void) | undefined;
  readonly onDeletePermanently: (message: MessageSummary) => void;
  readonly title?: string;
  readonly only?: ReadonlyArray<MenuItemId>;
  readonly extras?: ReadonlyArray<SheetExtra>;
}) {
  const { actions } = props;
  const [page, setPage] = useState<MenuItem | null>(null);
  const blocked = useChangesBlocked();
  const message = actions.current;
  const only = props.only;
  const groups = menuGroupsFor(actions, props.inSearch)
    .map((group) => (only === undefined ? group : group.filter((item) => only.includes(item.id))))
    .filter((group) => group.length > 0);
  const run =
    message === null
      ? null
      : menuRunners(actions, message, props.onOpenMessage, props.onDeletePermanently);
  const extras = props.extras ?? [];

  const change = (open: boolean) => {
    if (!open) setPage(null);
    props.onOpenChange(open);
  };

  const choose = (task: (() => unknown) | null | undefined) => {
    change(false);
    void task?.();
  };

  const title = page?.label ?? props.title ?? message?.subject ?? "";

  return (
    <Drawer.Root open={props.open} onOpenChange={change}>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-40 bg-black/40" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
          <Drawer.Popup
            data-sheet="actions"
            className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-xl border border-b-0 border-border bg-surface-raised px-safe pb-safe text-foreground shadow-2xl outline-none"
          >
            <Drawer.Content className="flex min-h-0 flex-1 flex-col">
              <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-border px-2">
                {page === null ? null : (
                  <button
                    type="button"
                    aria-label="Back"
                    onClick={() => setPage(null)}
                    className="flex size-11 shrink-0 items-center justify-center rounded-md text-accent active:bg-surface"
                  >
                    <ChevronLeft className="size-5" />
                  </button>
                )}
                <Drawer.Title
                  className={`min-w-0 flex-1 truncate py-2 text-sm font-semibold ${page === null ? "px-2" : ""}`}
                >
                  {title === "" ? "(no subject)" : title}
                </Drawer.Title>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
                {page === null ? (
                  <>
                    {groups.map((group, index) => (
                      <ul
                        key={group[0]!.id}
                        className={index === 0 ? "" : "border-t border-border"}
                      >
                        {group.map((item) => (
                          <li key={item.id}>
                            <SheetButton
                              disabled={
                                item.disabled === true || (blocked && !worksOffline.has(item.id))
                              }
                              danger={item.danger}
                              onClick={() =>
                                item.submenu === true ? setPage(item) : choose(run?.[item.id])
                              }
                            >
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span>{item.label}</span>
                                {item.hint === undefined ? null : (
                                  <span className="text-xs text-muted">{item.hint}</span>
                                )}
                              </span>
                              {item.submenu === true ? (
                                <ChevronRight className="size-4 text-muted" />
                              ) : null}
                            </SheetButton>
                          </li>
                        ))}
                      </ul>
                    ))}
                    {extras.length === 0 ? null : (
                      <ul className={groups.length === 0 ? "" : "border-t border-border"}>
                        {extras.map((extra) => (
                          <li key={extra.id}>
                            <SheetButton onClick={() => choose(extra.run)}>
                              <span className="flex-1">{extra.label}</span>
                            </SheetButton>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                ) : (
                  <ul>
                    {submenuOptions(page, actions, props.now).map((option) => {
                      const Icon = option.icon;
                      return (
                        <li key={option.key}>
                          <SheetButton disabled={blocked} onClick={() => choose(option.run)}>
                            {Icon === undefined ? null : <Icon className="size-4 text-muted" />}
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span>{option.label}</span>
                              {option.hint === undefined ? null : (
                                <span className="text-xs text-muted">{option.hint}</span>
                              )}
                            </span>
                            {option.detail === undefined ? null : (
                              <span className="text-sm text-muted">{option.detail}</span>
                            )}
                            {option.checked === true ? (
                              <Check className="size-4 text-accent" aria-label="Current" />
                            ) : null}
                          </SheetButton>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

export function MessageSheet(props: MessageSheetProps) {
  const actions = useMessageActions(props.message);
  const now = useNow(60_000);
  const setPendingDelete = useAtomSet(pendingDeleteAtom);
  return (
    <ActionSheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      actions={actions}
      inSearch={props.inSearch}
      now={now}
      onOpenMessage={props.onOpenMessage}
      onDeletePermanently={setPendingDelete}
    />
  );
}
