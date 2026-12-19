import { useAtom } from "@effect/atom-react";
import { snoozeOptions } from "@kinglet/contracts";
import { AlarmClockOff, Clock } from "lucide-react";
import { useEffect, useRef } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import type { MessageActions } from "../../hooks/useMessageActions.ts";
import { useNow } from "../../hooks/useNow.ts";
import { formatFullDate } from "../../lib/format.ts";
import { snoozeMenuOpenAtom } from "../../state/mail.ts";
import { IconButton } from "../ui/Button.tsx";

export const optionTime = (date: Date, now: Date) =>
  date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

export function SnoozeMenu(props: { readonly actions: MessageActions }) {
  const { actions } = props;
  const blocked = useChangesBlocked();
  const [open, setOpen] = useAtom(snoozeMenuOpenAtom);
  const now = useNow(60_000);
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

  const choose = (run: () => unknown) => {
    setOpen(false);
    void run();
  };

  return (
    <div ref={ref} className="relative">
      <IconButton
        aria-label={actions.snoozedUntil === null ? "Snooze (b)" : "Snoozed (b)"}
        title={
          actions.snoozedUntil === null
            ? "Snooze (b)"
            : `Snoozed until ${formatFullDate(actions.snoozedUntil)} (b)`
        }
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={actions.current === null || blocked}
        onClick={() => setOpen(!open)}
      >
        <Clock className={`size-4 ${actions.snoozedUntil === null ? "" : "text-accent"}`} />
      </IconButton>
      {open ? (
        <div
          role="menu"
          className="absolute top-full right-0 z-20 mt-1 flex w-56 flex-col rounded-md border border-border bg-surface-raised p-1 shadow-lg"
        >
          {snoozeOptions(now).map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitem"
              className="flex items-center justify-between gap-3 rounded px-2 py-1.5 text-left text-sm hover:bg-surface"
              onClick={() => choose(() => actions.snooze(option.until))}
            >
              {option.label}
              <span className="text-xs text-muted">{optionTime(option.until, now)}</span>
            </button>
          ))}
          {actions.snoozedUntil === null ? null : (
            <button
              type="button"
              role="menuitem"
              className="mt-1 flex items-center gap-2 rounded border-t border-border px-2 py-1.5 text-left text-sm hover:bg-surface"
              onClick={() => choose(actions.unsnooze)}
            >
              <AlarmClockOff className="size-3.5 text-muted" /> Unsnooze
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
