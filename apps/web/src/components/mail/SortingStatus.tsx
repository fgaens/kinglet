import { useAtom } from "@effect/atom-react";
import type {
  DeliveryHold,
  MessageId,
  MessageListScope,
  PendingDelivery,
  SortingMessage,
} from "@kinglet/contracts";
import { Hourglass } from "lucide-react";
import { scopeKey, showPendingAtom } from "../../state/mail.ts";
import { Button } from "../ui/Button.tsx";

export const appearTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export const holdText = (hold: DeliveryHold | null, detail?: string) => {
  switch (hold) {
    case "noAgent":
      return "No agent is signed in.";
    case "usageLimit":
      return detail === undefined ? "Paused." : `Paused: ${detail}.`;
    case "agentError":
      return "The agent failed and will try again.";
    case "approval":
      return `${detail ?? "A rule"} waits for your approval.`;
    case "busy":
    case null:
      return null;
  }
};

export const sortingText = (pending: PendingDelivery) => {
  const count = pending.count === 1 ? "Sorting 1 message" : `Sorting ${pending.count} messages`;
  const tail = [
    holdText(pending.hold, pending.detail),
    pending.until === null ? null : `They appear by ${appearTime(pending.until)}`,
  ]
    .filter((part) => part !== null)
    .join(" ");
  return tail === "" ? count : `${count} · ${tail}`;
};

export const badgeText = (hold: DeliveryHold | null) => {
  switch (hold) {
    case "noAgent":
      return "No agent";
    case "usageLimit":
      return "Paused";
    case "agentError":
      return "Agent error";
    case "approval":
      return "Waits for approval";
    case "busy":
    case null:
      return "Sorting";
  }
};

export const sortingOf = (
  sorting: ReadonlyArray<SortingMessage> | undefined,
  messageId: MessageId,
) => {
  const entry = sorting?.find((candidate) => candidate.messageId === messageId);
  return entry === undefined ? undefined : entry.hold;
};

export function SortingBadge(props: { readonly hold: DeliveryHold | null }) {
  return (
    <span className="shrink-0 rounded bg-surface px-1.5 py-px text-[11px] font-medium text-muted">
      {badgeText(props.hold)}
    </span>
  );
}

export function SortingLine(props: {
  readonly pending: PendingDelivery | undefined;
  readonly shown: boolean;
  readonly onToggle: () => void;
}) {
  const pending = props.pending;
  if (pending === undefined || pending.count === 0) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-surface px-4 py-1.5 text-xs text-muted">
      <Hourglass className="size-3.5 shrink-0" />
      <span role="status" className="min-w-0 flex-1">
        {sortingText(pending)}
      </span>
      <Button
        variant="ghost"
        className="h-6 px-2 text-xs"
        aria-pressed={props.shown}
        onClick={props.onToggle}
      >
        {props.shown ? "Hide" : "Show"}
      </Button>
    </div>
  );
}

export function SortingStatus(props: {
  readonly scope: MessageListScope;
  readonly pending: PendingDelivery | undefined;
}) {
  const [shown, setShown] = useAtom(showPendingAtom(scopeKey(props.scope)));
  return <SortingLine pending={props.pending} shown={shown} onToggle={() => setShown(!shown)} />;
}
