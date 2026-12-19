import { useAtom } from "@effect/atom-react";
import { SENDER_NOTIFY_LABELS, SENDER_NOTIFY_OPTIONS, type SenderNotify } from "@kinglet/contracts";
import { BellRing, Check } from "lucide-react";
import { useEffect, useRef } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import type { MessageActions } from "../../hooks/useMessageActions.ts";
import { notifyMenuOpenAtom } from "../../state/mail.ts";
import { IconButton } from "../ui/Button.tsx";

export const notifyOptionHints: Record<SenderNotify, string> = {
  default: "Follow your notification settings",
  always: "Even from The Feed or Paper Trail",
  never: "Unless you watch the conversation",
};

export function NotifyMenuContent(props: {
  readonly who: string;
  readonly notify: SenderNotify;
  readonly watched: boolean;
  readonly onNotify: (notify: SenderNotify) => void;
  readonly onToggleWatch: () => void;
}) {
  return (
    <div
      role="menu"
      aria-label="Notifications"
      className="absolute top-full right-0 z-20 mt-1 flex w-72 flex-col rounded-md border border-border bg-surface-raised p-1 shadow-lg"
    >
      <p className="truncate px-2 py-1 text-xs text-muted">Notify me about mail from {props.who}</p>
      {SENDER_NOTIFY_OPTIONS.map((option) => (
        <button
          key={option}
          type="button"
          role="menuitemradio"
          aria-checked={props.notify === option}
          className="flex items-start gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-surface"
          onClick={() => props.onNotify(option)}
        >
          <span className="flex size-4 shrink-0 items-center justify-center pt-0.5">
            {props.notify === option ? <Check className="size-3.5 text-accent" /> : null}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span>{SENDER_NOTIFY_LABELS[option]}</span>
            <span className="text-xs text-muted">{notifyOptionHints[option]}</span>
          </span>
        </button>
      ))}
      <div className="my-1 h-px bg-border" />
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={props.watched}
        className="flex items-start gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-surface"
        onClick={props.onToggleWatch}
      >
        <span className="flex size-4 shrink-0 items-center justify-center pt-0.5">
          {props.watched ? <Check className="size-3.5 text-accent" /> : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span>Notify me about replies</span>
          <span className="text-xs text-muted">Every new message in this conversation</span>
        </span>
      </button>
    </div>
  );
}

export function NotifyMenu(props: { readonly actions: MessageActions }) {
  const { actions } = props;
  const blocked = useChangesBlocked();
  const [open, setOpen] = useAtom(notifyMenuOpenAtom);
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
  const who = sender === undefined ? "this sender" : sender.name.trim() || sender.address;
  const active = actions.watched || actions.senderNotify !== "default";

  return (
    <div ref={ref} className="relative">
      <IconButton
        aria-label="Notifications"
        title="Notifications"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={actions.current === null || blocked}
        onClick={() => setOpen(!open)}
      >
        <BellRing className={`size-4 ${active ? "text-accent" : ""}`} />
      </IconButton>
      {open ? (
        <NotifyMenuContent
          who={who}
          notify={actions.senderNotify}
          watched={actions.watched}
          onNotify={(notify) => {
            setOpen(false);
            void actions.setSenderNotify(notify);
          }}
          onToggleWatch={() => {
            setOpen(false);
            void actions.toggleWatch();
          }}
        />
      ) : null}
    </div>
  );
}
