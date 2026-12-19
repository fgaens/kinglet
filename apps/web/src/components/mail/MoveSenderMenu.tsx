import { useAtom } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  SENDER_DESTINATIONS,
  type SenderDestination,
} from "@kinglet/contracts";
import { Check, Inbox, Newspaper, Receipt, Signpost, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import type { MessageActions } from "../../hooks/useMessageActions.ts";
import { moveSenderMenuOpenAtom } from "../../state/mail.ts";
import { IconButton } from "../ui/Button.tsx";

export const destinationIcons: Record<SenderDestination, LucideIcon> = {
  imbox: Inbox,
  feed: Newspaper,
  paperTrail: Receipt,
};

export function MoveSenderMenu(props: { readonly actions: MessageActions }) {
  const { actions } = props;
  const blocked = useChangesBlocked();
  const [open, setOpen] = useAtom(moveSenderMenuOpenAtom);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !ref.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open, setOpen]);

  const sender = actions.current?.from[0];
  const who = sender === undefined ? "sender" : sender.name.trim() || sender.address;

  return (
    <div ref={ref} className="relative">
      <IconButton
        aria-label="Move sender to (d)"
        title="Move sender to (d)"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={actions.current === null || blocked}
        onClick={() => setOpen(!open)}
      >
        <Signpost className="size-4" />
      </IconButton>
      {open ? (
        <div
          role="menu"
          aria-label="Move sender to"
          className="absolute top-full right-0 z-20 mt-1 flex w-64 flex-col rounded-md border border-border bg-surface-raised p-1 shadow-lg"
        >
          <p className="truncate px-2 py-1 text-xs text-muted">Move {who} to…</p>
          {SENDER_DESTINATIONS.map((destination) => {
            const Icon = destinationIcons[destination];
            const here = actions.currentDestination === destination;
            return (
              <button
                key={destination}
                type="button"
                role="menuitem"
                className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-surface"
                onClick={() => {
                  setOpen(false);
                  void actions.moveSender(destination);
                }}
              >
                <Icon className="size-4 text-muted" />
                <span className="flex-1">{DESTINATION_LABELS[destination]}</span>
                {here ? <Check className="size-3.5 text-accent" aria-label="Current" /> : null}
              </button>
            );
          })}
          <p className="px-2 pt-1 pb-0.5 text-[11px] text-muted">
            Applies to all their mail, past and future.
          </p>
        </div>
      ) : null}
    </div>
  );
}
