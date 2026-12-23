import { useAtomSet } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  SENDER_CATEGORY_LABELS,
  SENDER_DESTINATIONS,
  type MessageId,
  type ScreenedSender,
  type ScreeningDecision,
  type SenderCategory,
  type SenderDestination,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { Check, ChevronDown, MailX, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useChangesBlocked } from "../../hooks/useConnection.ts";
import { useDefaultProvider } from "../../hooks/useStartThread.ts";
import { preselectedDestination, type ScreenerActions } from "../../hooks/useScreenerActions.ts";
import { SettingsLink } from "../settings/SettingsLink.tsx";
import { destinationIcons } from "./senderChoices.ts";
import { formatListDate } from "../../lib/format.ts";
import { noticeAtom, selectedMessageIdAtom } from "../../state/mail.ts";
import { screenerKeys, suggestSendersAtom } from "../../state/screener.ts";
import { FoldersButton } from "../shell/CompactNav.tsx";
import { Button } from "../ui/Button.tsx";

export interface BatchAction {
  readonly label: string;
  readonly decision: ScreeningDecision;
  readonly destination?: SenderDestination;
  readonly addresses: ReadonlyArray<string>;
}

const batches: ReadonlyArray<{
  readonly categories: ReadonlyArray<SenderCategory>;
  readonly decision: ScreeningDecision;
  readonly destination?: SenderDestination;
  readonly label: string;
}> = [
  { categories: ["person"], decision: "allowed", destination: "imbox", label: "Allow all people" },
  {
    categories: ["newsletter"],
    decision: "allowed",
    destination: "feed",
    label: "Allow all newsletters",
  },
  {
    categories: ["transactional", "notification"],
    decision: "allowed",
    destination: "paperTrail",
    label: "Allow all receipts and notifications",
  },
  { categories: ["outreach"], decision: "denied", label: "Deny all cold outreach" },
];

export const batchActions = (senders: ReadonlyArray<ScreenedSender>): ReadonlyArray<BatchAction> =>
  batches.flatMap(({ categories, ...batch }) => {
    const addresses = senders
      .filter(
        (sender) => sender.suggestion !== null && categories.includes(sender.suggestion.category),
      )
      .map((sender) => sender.address);
    return addresses.length === 0 ? [] : [{ ...batch, addresses }];
  });

export function AllowButton(props: {
  readonly sender: ScreenedSender;
  readonly selected: boolean;
  readonly onAllow: (destination: SenderDestination) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const blocked = useChangesBlocked();
  const preselected = preselectedDestination(props.sender);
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
  }, [open]);
  return (
    <div ref={ref} className="relative flex">
      <Button
        className="h-7 rounded-r-none px-2 text-xs"
        aria-label={`Allow ${props.sender.address} to ${DESTINATION_LABELS[preselected]}`}
        title={props.selected ? "Allow (y)" : undefined}
        disabled={blocked}
        onClick={(event) => {
          event.stopPropagation();
          props.onAllow(preselected);
        }}
      >
        <Check className="size-3.5 text-success" />
        Allow
        <span className="font-normal text-muted">→ {DESTINATION_LABELS[preselected]}</span>
      </Button>
      <Button
        className="h-7 rounded-l-none border-l-0 px-1"
        aria-label={`Allow ${props.sender.address} to…`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={blocked}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        <ChevronDown className="size-3.5" />
      </Button>
      {open ? (
        <div
          role="menu"
          aria-label={`Allow ${props.sender.address} to`}
          className="absolute top-full left-0 z-20 mt-1 flex w-48 flex-col rounded-md border border-border bg-surface-raised p-1 shadow-lg"
        >
          {SENDER_DESTINATIONS.map((destination) => {
            const Icon = destinationIcons[destination];
            return (
              <button
                key={destination}
                type="button"
                role="menuitem"
                className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-surface"
                onClick={(event) => {
                  event.stopPropagation();
                  setOpen(false);
                  props.onAllow(destination);
                }}
              >
                <Icon className="size-4 text-muted" />
                <span className="flex-1">Allow to {DESTINATION_LABELS[destination]}</span>
                {destination === preselected ? (
                  <Check className="size-3.5 text-accent" aria-label="Suggested" />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const tones: Record<SenderCategory, string> = {
  person: "bg-accent-soft text-accent",
  newsletter: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  transactional: "bg-success/15 text-success",
  notification: "bg-surface text-muted",
  outreach: "bg-warning/15 text-warning",
};

const count = (n: number) => (n === 1 ? "1 message" : `${n} messages`);

export function SenderCard(props: {
  readonly sender: ScreenedSender;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onOpen: (messageId: MessageId) => void;
  readonly onDecide: (decision: ScreeningDecision, destination?: SenderDestination) => void;
  readonly onDenyAndUnsubscribe?: (() => void) | undefined;
}) {
  const { sender } = props;
  const { onDenyAndUnsubscribe } = props;
  const label = sender.name.trim() === "" ? sender.address : sender.name;
  const pending = sender.decision === "pending";
  const blocked = useChangesBlocked();
  return (
    <li
      aria-label={sender.address}
      aria-current={props.selected ? "true" : undefined}
      onClick={props.onSelect}
      className={`flex flex-col gap-2 border-b border-border px-4 py-3 ${
        props.selected ? "bg-accent-soft" : "hover:bg-surface"
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-raised text-sm font-semibold"
        >
          {label.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{label}</span>
            <span className="shrink-0 text-xs text-muted tabular-nums">
              {count(sender.messageCount)}
            </span>
          </div>
          {label === sender.address ? null : (
            <div className="truncate text-xs text-muted">{sender.address}</div>
          )}
          {sender.suggestion === null ? null : (
            <div className="mt-1 flex min-w-0 items-center gap-1.5">
              <span
                className={`shrink-0 rounded px-1.5 py-px text-[11px] font-medium ${tones[sender.suggestion.category]}`}
              >
                {SENDER_CATEGORY_LABELS[sender.suggestion.category]}
              </span>
              <span className="truncate text-xs text-muted">{sender.suggestion.reason}</span>
            </div>
          )}
        </div>
      </div>
      {sender.samples.length === 0 ? null : (
        <ul className="ml-12 flex flex-col gap-0.5">
          {sender.samples.map((sample) => (
            <li key={sample.messageId}>
              <button
                type="button"
                className="flex w-full min-w-0 items-center gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-surface-raised"
                onClick={(event) => {
                  event.stopPropagation();
                  props.onOpen(sample.messageId);
                }}
              >
                <span className="min-w-0 flex-1 truncate">{sample.subject || "(no subject)"}</span>
                <time className="shrink-0 text-muted tabular-nums">
                  {formatListDate(sample.date)}
                </time>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="ml-12 flex gap-2">
        <AllowButton
          sender={sender}
          selected={props.selected}
          onAllow={(destination) => props.onDecide("allowed", destination)}
        />
        {pending ? (
          <Button
            className="h-7 px-2 text-xs"
            aria-label={`Deny ${sender.address}`}
            title={props.selected ? "Deny (n)" : undefined}
            disabled={blocked}
            onClick={(event) => {
              event.stopPropagation();
              props.onDecide("denied");
            }}
          >
            <X className="size-3.5 text-danger" />
            Deny
          </Button>
        ) : null}
        {pending && sender.unsubscribeMessageId !== null && onDenyAndUnsubscribe !== undefined ? (
          <Button
            className="h-7 px-2 text-xs"
            aria-label={`Deny and unsubscribe from ${sender.address}`}
            title="Denies the sender and asks them to stop: a one-click request, or an unsubscribe email from your account"
            disabled={blocked}
            onClick={(event) => {
              event.stopPropagation();
              onDenyAndUnsubscribe();
            }}
          >
            <MailX className="size-3.5 text-danger" />
            Deny & unsubscribe
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function SenderList(props: {
  readonly view: "pending" | "denied";
  readonly senders: ReadonlyArray<ScreenedSender> | null;
  readonly selected: string | null;
  readonly onSelect: (address: string) => void;
  readonly onOpen: (messageId: MessageId) => void;
  readonly onDecide: (
    addresses: ReadonlyArray<string>,
    decision: ScreeningDecision,
    destination?: SenderDestination,
  ) => void;
  readonly onDenyAndUnsubscribe?: ((sender: ScreenedSender) => void) | undefined;
}) {
  const { onDenyAndUnsubscribe } = props;
  const blocked = useChangesBlocked();
  if (props.senders === null) return <p className="p-6 text-center text-sm text-muted">Loading…</p>;
  if (props.senders.length === 0) {
    return (
      <p className="p-6 text-center text-sm text-muted">
        {props.view === "pending"
          ? "No one is waiting. Mail from first-time senders shows up here."
          : "No screened-out senders."}
      </p>
    );
  }
  const batch = props.view === "pending" ? batchActions(props.senders) : [];
  return (
    <>
      {batch.length === 0 ? null : (
        <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-border px-4 py-2">
          {batch.map((action) => (
            <button
              key={action.label}
              type="button"
              className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted hover:border-accent hover:text-foreground disabled:opacity-50"
              disabled={blocked}
              onClick={() => props.onDecide(action.addresses, action.decision, action.destination)}
            >
              {action.label}
              <span className="tabular-nums opacity-70">{action.addresses.length}</span>
            </button>
          ))}
        </div>
      )}
      <ul>
        {props.senders.map((sender) => (
          <SenderCard
            key={sender.address}
            sender={sender}
            selected={sender.address === props.selected}
            onSelect={() => props.onSelect(sender.address)}
            onOpen={props.onOpen}
            onDecide={(decision, destination) =>
              props.onDecide([sender.address], decision, destination)
            }
            onDenyAndUnsubscribe={
              onDenyAndUnsubscribe === undefined ? undefined : () => onDenyAndUnsubscribe(sender)
            }
          />
        ))}
      </ul>
    </>
  );
}

function SuggestButton(props: { readonly senders: ReadonlyArray<ScreenedSender> }) {
  const provider = useDefaultProvider();
  const suggest = useAtomSet(suggestSendersAtom, { mode: "promiseExit" });
  const setNotice = useAtomSet(noticeAtom);
  const [running, setRunning] = useState(false);
  const blocked = useChangesBlocked();
  const unsuggested = props.senders.filter((sender) => sender.suggestion === null).length;
  if (provider === null || unsuggested === 0) return null;
  const run = async () => {
    setRunning(true);
    const exit = await suggest({ payload: { provider }, reactivityKeys: screenerKeys });
    setRunning(false);
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      setNotice({
        id: Date.now(),
        text: error._tag === "Some" ? error.value.message : "Suggestions failed",
      });
    } else if (exit.value.remaining > 0) {
      setNotice({
        id: Date.now(),
        text: `Suggested ${exit.value.suggested} senders; ${exit.value.remaining} left. Run Suggest again for more.`,
      });
    }
  };
  return (
    <Button
      variant="ghost"
      className="h-7 px-2 text-xs"
      disabled={running || blocked}
      onClick={run}
      title={`Ask the assistant to sort ${unsuggested} senders. You still decide.`}
    >
      <Sparkles className="size-3.5 text-accent" />
      {running ? "Suggesting…" : "Suggest"}
    </Button>
  );
}

export function ScreenerView(props: {
  readonly view: "pending" | "denied";
  readonly actions: ScreenerActions;
  readonly onShowFolders: () => void;
  readonly onOpenMessage: () => void;
}) {
  const setSelectedMessage = useAtomSet(selectedMessageIdAtom);
  const { actions } = props;
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <FoldersButton onClick={props.onShowFolders} />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {props.view === "pending" ? "Screener" : "Screened out"}
        </h1>
        {props.view === "pending" && actions.senders !== null ? (
          <SuggestButton senders={actions.senders} />
        ) : null}
      </header>
      <p className="shrink-0 border-b border-border px-4 py-2 text-xs text-muted">
        {props.view === "pending"
          ? "First-time senders wait here. Allow them into the Inbox, The Feed or Paper Trail, or deny to keep their mail out. Nothing is deleted."
          : "Mail from these senders stays out of your inbox. Allow a sender to bring it back."}{" "}
        <SettingsLink section="senders" className="text-xs text-accent hover:underline">
          Manage senders
        </SettingsLink>
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SenderList
          view={props.view}
          senders={actions.senders}
          selected={actions.selected}
          onSelect={actions.select}
          onOpen={(messageId) => {
            setSelectedMessage(messageId);
            props.onOpenMessage();
          }}
          onDecide={actions.decide}
          onDenyAndUnsubscribe={actions.denyAndUnsubscribe}
        />
      </div>
    </>
  );
}
