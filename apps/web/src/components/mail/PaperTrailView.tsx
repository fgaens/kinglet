import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  type MessageId,
  type MessageListScope,
  type MessageSummary,
  type PendingMode,
  type SenderBundle,
  type SideDestination,
} from "@kinglet/contracts";
import { AsyncResult } from "effect/reactivity";
import { ChevronDown, ChevronRight, Menu } from "lucide-react";
import { useState } from "react";
import { formatListDate } from "../../lib/format.ts";
import {
  messageListAtom,
  messageListKey,
  scopeKey,
  selectedMessageIdAtom,
  showPendingAtom,
} from "../../state/mail.ts";
import { bundlesAtom, bundlesKey } from "../../state/senders.ts";
import { IconButton } from "../ui/Button.tsx";
import { MessageRow } from "./MessageList.tsx";
import { SortingStatus, sortingOf } from "./SortingStatus.tsx";

const count = (n: number) => (n === 1 ? "1 message" : `${n} messages`);

export function BundleRow(props: {
  readonly bundle: SenderBundle;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const { bundle } = props;
  const label = bundle.name === "" ? bundle.address : bundle.name;
  const Chevron = props.open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      aria-expanded={props.open}
      aria-label={`${label}, ${count(bundle.count)}`}
      onClick={props.onToggle}
      className={`flex w-full min-w-0 items-start gap-3 border-b border-border px-4 py-2.5 text-left ${
        props.open ? "bg-surface" : "hover:bg-surface"
      }`}
    >
      <span
        aria-hidden
        className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-raised text-sm font-semibold"
      >
        {label.charAt(0).toUpperCase()}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          {bundle.unread > 0 ? (
            <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />
          ) : null}
          <span
            className={`min-w-0 flex-1 truncate text-sm ${bundle.unread > 0 ? "font-semibold" : ""}`}
          >
            {label}
          </span>
          <span className="shrink-0 rounded-full bg-surface-raised px-1.5 text-[11px] font-medium text-muted tabular-nums">
            {bundle.count}
          </span>
          <time className="shrink-0 text-xs text-muted tabular-nums">
            {formatListDate(bundle.latestAt)}
          </time>
        </span>
        <span className="truncate text-sm text-foreground/90">
          {bundle.latestSubject || "(no subject)"}
        </span>
      </span>
      <Chevron className="mt-1 size-4 shrink-0 text-muted" />
    </button>
  );
}

function BundleMessages(props: {
  readonly address: string;
  readonly pending: PendingMode;
  readonly selectedId: MessageId | null;
  readonly onOpen: (message: MessageSummary) => void;
}) {
  const result = useAtomValue(
    messageListAtom(messageListKey({ _tag: "sender", address: props.address }, 50, props.pending)),
  );
  const list = AsyncResult.getOrElse(result, () => null);
  if (list === null) return <p className="px-4 py-2 text-xs text-muted">Loading…</p>;
  return (
    <ul className="border-l-2 border-accent/40 bg-surface/50 pl-2">
      {list.messages.map((message) => (
        <MessageRow
          key={message.id}
          message={message}
          selected={message.id === props.selectedId}
          accountColor={null}
          triage={undefined}
          snoozedUntil={undefined}
          sorting={sortingOf(list.sorting, message.id)}
          onOpen={() => props.onOpen(message)}
        />
      ))}
    </ul>
  );
}

export function BundleList(props: {
  readonly bundles: ReadonlyArray<SenderBundle> | null;
  readonly pending?: PendingMode;
  readonly empty: string;
  readonly selectedId: MessageId | null;
  readonly onOpen: (message: MessageSummary) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (props.bundles === null) return <p className="p-6 text-center text-sm text-muted">Loading…</p>;
  if (props.bundles.length === 0)
    return <p className="p-6 text-center text-sm text-muted">{props.empty}</p>;
  return (
    <ul>
      {props.bundles.map((bundle) => (
        <li key={bundle.address}>
          <BundleRow
            bundle={bundle}
            open={open === bundle.address}
            onToggle={() => setOpen(open === bundle.address ? null : bundle.address)}
          />
          {open === bundle.address ? (
            <BundleMessages
              address={bundle.address}
              pending={props.pending ?? "hide"}
              selectedId={props.selectedId}
              onOpen={props.onOpen}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function PaperTrailView(props: {
  readonly destination: SideDestination;
  readonly onShowFolders: () => void;
  readonly onOpenMessage: () => void;
}) {
  const scope: MessageListScope = { _tag: "destination", destination: props.destination };
  const showPending = useAtomValue(showPendingAtom(scopeKey(scope)));
  const pending = showPending ? "show" : "hide";
  const result = useAtomValue(bundlesAtom(bundlesKey(props.destination, pending)));
  const status = AsyncResult.getOrElse(
    useAtomValue(messageListAtom(messageListKey(scope, 1, pending))),
    () => null,
  );
  const [selectedId, setSelectedId] = useAtom(selectedMessageIdAtom);
  const bundles = AsyncResult.getOrElse(result, () => null);
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <IconButton
          aria-label="Show folders"
          className="-ml-2 md:hidden"
          onClick={props.onShowFolders}
        >
          <Menu className="size-5" />
        </IconButton>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {DESTINATION_LABELS[props.destination]}
        </h1>
        {result.waiting ? <span className="text-xs text-muted">Updating…</span> : null}
      </header>
      <p className="shrink-0 border-b border-border px-4 py-2 text-xs text-muted">
        Receipts and notifications, bundled per sender. They never notify you.
      </p>
      <SortingStatus scope={scope} pending={status?.pending} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <BundleList
          bundles={bundles}
          pending={pending}
          empty='Nothing in Paper Trail. Move a sender of receipts here with "Move sender to" (d).'
          selectedId={selectedId}
          onOpen={(message) => {
            setSelectedId(message.id);
            props.onOpenMessage();
          }}
        />
      </div>
    </>
  );
}
