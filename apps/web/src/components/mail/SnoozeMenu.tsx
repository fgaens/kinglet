import { useAtom } from "@effect/atom-react";
import { snoozeOptions } from "@kinglet/contracts";
import { AlarmClockOff } from "lucide-react";

import { useChangesBlocked } from "../../hooks/useConnection.ts";
import type { MessageActions } from "../../hooks/useMessageActions.ts";
import { useNow } from "../../hooks/useNow.ts";
import { formatFullDate } from "../../lib/format.ts";
import { snoozeMenuOpenAtom } from "../../state/mail.ts";
import { Dialog } from "../ui/Dialog.tsx";

export const optionTime = (date: Date, now: Date) =>
  date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

export function SnoozeMenu(props: { readonly actions: MessageActions }) {
  const { actions } = props;
  const blocked = useChangesBlocked();
  const [open, setOpen] = useAtom(snoozeMenuOpenAtom);
  const now = useNow(60_000);
  const choose = (run: () => unknown) => {
    setOpen(false);
    void run();
  };

  return (
    <Dialog
      open={open && actions.current !== null}
      onOpenChange={setOpen}
      width="max-w-sm"
      title="Snooze message"
    >
      <div className="flex flex-col">
        {snoozeOptions(now).map((option) => (
          <button
            key={option.id}
            type="button"
            disabled={blocked}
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
            disabled={blocked}
            className="mt-1 flex items-center gap-2 rounded border-t border-border px-2 py-1.5 text-left text-sm hover:bg-surface"
            onClick={() => choose(actions.unsnooze)}
          >
            <AlarmClockOff className="size-3.5 text-muted" /> Unsnooze ·{" "}
            {formatFullDate(actions.snoozedUntil)}
          </button>
        )}
      </div>
    </Dialog>
  );
}
