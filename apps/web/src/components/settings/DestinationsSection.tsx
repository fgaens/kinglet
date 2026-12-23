import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DESTINATION_LABELS,
  SENDER_CATEGORY_LABELS,
  SENDER_DESTINATIONS,
  SENDER_NOTIFY_OPTIONS,
  destinationForCategory,
  type DestinationSummary,
  type ScreeningDecision,
  type SenderDestination,
  type SenderInfo,
  type SenderListInput,
  type SenderListResult,
  type SenderNotify,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Search, Sparkles } from "lucide-react";
import { useState } from "react";
import { useDefaultProvider } from "../../hooks/useStartThread.ts";
import { decisionKeys } from "../../hooks/useScreenerActions.ts";
import { decideSendersAtom } from "../../state/screener.ts";
import {
  applySuggestionsAtom,
  destinationChangeKeys,
  destinationSummaryAtom,
  senderListAtom,
  senderKeys,
  senderListKey,
  setDestinationAtom,
  setNotifyAtom,
  suggestDestinationsAtom,
} from "../../state/senders.ts";
import { settingsAtom } from "../../state/settings.ts";
import { destinationIcons } from "../mail/senderChoices.ts";
import { ScreenerSection } from "./ScreenerSection.tsx";
import { Button } from "../ui/Button.tsx";
import { Input, Select } from "../ui/Field.tsx";

export const notifyChoiceLabels: Record<SenderNotify, string> = {
  default: "Default notifications",
  always: "Always notify",
  never: "Never notify",
};

export type SenderFilter = SenderDestination | "proposals" | null;

const senders = (n: number) => (n === 1 ? "1 sender" : `${n} senders`);

const decisionLabels: Record<NonNullable<SenderInfo["decision"]>, string> = {
  allowed: "Allowed",
  pending: "Waiting in the Screener",
  denied: "Screened out",
};

export const proposalOf = (sender: SenderInfo): SenderDestination | null => {
  if (sender.destinationChosen || sender.suggestion === null) return null;
  if (sender.decision === "pending" || sender.decision === "denied") return null;
  const destination = destinationForCategory(sender.suggestion.category);
  return destination === null || destination === sender.destination ? null : destination;
};

const chipClass = (active: boolean) =>
  `inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${
    active
      ? "border-accent bg-accent-soft text-foreground"
      : "border-border text-muted hover:border-accent hover:text-foreground"
  }`;

function DestinationPicker(props: {
  readonly sender: SenderInfo;
  readonly onChange: (destination: SenderDestination) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={`Destination of ${props.sender.address}`}
      className="flex max-w-full flex-wrap gap-1 rounded-md border border-border p-0.5"
    >
      {SENDER_DESTINATIONS.map((destination) => {
        const Icon = destinationIcons[destination];
        const checked = props.sender.destination === destination;
        return (
          <button
            key={destination}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={DESTINATION_LABELS[destination]}
            title={DESTINATION_LABELS[destination]}
            onClick={() => {
              if (!checked) props.onChange(destination);
            }}
            className={`flex h-8 items-center justify-center gap-1 rounded px-1.5 text-xs ${
              checked ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface"
            }`}
          >
            <Icon className="size-3.5" />
            {DESTINATION_LABELS[destination]}
          </button>
        );
      })}
    </div>
  );
}

export function SenderRow(props: {
  readonly sender: SenderInfo;
  readonly screenerOn: boolean;
  readonly onSetDestination: (destination: SenderDestination) => void;
  readonly onSetNotify: (notify: SenderNotify) => void;
  readonly onDecide: (decision: ScreeningDecision) => void;
}) {
  const { sender } = props;
  const label = sender.name === "" ? sender.address : sender.name;
  const proposal = proposalOf(sender);
  return (
    <li aria-label={sender.address} className="flex flex-col gap-1.5 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-[1_1_170px]">
          <div className="truncate text-sm font-medium">{label}</div>
          <div className="truncate text-xs text-muted">
            {label === sender.address ? null : `${sender.address} · `}
            {sender.messageCount === 1 ? "1 message" : `${sender.messageCount} messages`}
            {!props.screenerOn || sender.decision === null
              ? null
              : ` · ${decisionLabels[sender.decision]}`}
          </div>
        </div>
        <Select
          aria-label={`Notifications for ${sender.address}`}
          title={notifyChoiceLabels[sender.notify]}
          className="h-7 w-40 shrink-0 px-1.5 text-xs"
          value={sender.notify}
          onChange={(event) => props.onSetNotify(event.target.value as SenderNotify)}
        >
          {SENDER_NOTIFY_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {notifyChoiceLabels[option]}
            </option>
          ))}
        </Select>
        <DestinationPicker sender={sender} onChange={props.onSetDestination} />
      </div>
      {proposal === null && !props.screenerOn ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {proposal === null || sender.suggestion === null ? null : (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-xs">
              <Sparkles className="size-3 shrink-0 text-accent" />
              <span className="truncate text-muted">
                {SENDER_CATEGORY_LABELS[sender.suggestion.category]}
                {sender.suggestion.reason === "" ? "" : `: ${sender.suggestion.reason}`}
              </span>
              <Button
                variant="ghost"
                className="h-6 shrink-0 px-1.5 text-xs text-accent"
                onClick={() => props.onSetDestination(proposal)}
              >
                Move to {DESTINATION_LABELS[proposal]}
              </Button>
            </span>
          )}
          {props.screenerOn && sender.decision !== "allowed" ? (
            <Button
              variant="ghost"
              className="h-6 px-1.5 text-xs"
              onClick={() => props.onDecide("allowed")}
            >
              Allow
            </Button>
          ) : null}
          {props.screenerOn && sender.decision !== "denied" ? (
            <Button
              variant="ghost"
              className="h-6 px-1.5 text-xs text-muted"
              onClick={() => props.onDecide("denied")}
            >
              Screen out
            </Button>
          ) : null}
        </div>
      )}
    </li>
  );
}

export function DestinationsForm(props: {
  readonly summary: DestinationSummary | null;
  readonly list: SenderListResult | null;
  readonly query: string;
  readonly filter: SenderFilter;
  readonly screenerOn: boolean;
  readonly canSuggest: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onQuery: (query: string) => void;
  readonly onFilter: (filter: SenderFilter) => void;
  readonly onSuggest: () => void;
  readonly onApplyAll: () => void;
  readonly onSetDestination: (address: string, destination: SenderDestination) => void;
  readonly onSetNotify: (address: string, notify: SenderNotify) => void;
  readonly onDecide: (address: string, decision: ScreeningDecision) => void;
}) {
  const { summary } = props;
  const filters: ReadonlyArray<{ readonly id: SenderFilter; readonly label: string }> = [
    { id: null, label: "All" },
    ...SENDER_DESTINATIONS.map((id) => ({ id, label: DESTINATION_LABELS[id] })),
    ...(summary !== null && summary.proposals > 0
      ? [{ id: "proposals" as const, label: "Suggested" }]
      : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Choose Inbox for important mail, The Feed for newsletters or Paper Trail for receipts.
        Destinations apply to past and future mail across all accounts without moving it on the
        server.
      </p>
      <ul className="grid grid-cols-3 gap-2" aria-label="Senders per destination">
        {SENDER_DESTINATIONS.map((destination) => {
          const Icon = destinationIcons[destination];
          return (
            <li
              key={destination}
              className="flex flex-col gap-1 rounded-lg border border-border bg-surface-raised px-3 py-2"
            >
              <span className="flex items-center gap-1.5 text-xs text-muted">
                <Icon className="size-3.5" />
                {DESTINATION_LABELS[destination]}
              </span>
              <span className="text-sm font-medium tabular-nums">
                {summary === null ? "…" : senders(summary[destination].senders)}
              </span>
            </li>
          );
        })}
      </ul>
      {summary !== null &&
      (summary.proposals > 0 || (props.canSuggest && summary.unsuggested > 0)) ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
          <Sparkles className="size-4 shrink-0 text-accent" />
          <span className="min-w-0 flex-1">
            {summary.proposals > 0
              ? `The assistant suggests moving ${senders(summary.proposals)}. Review them below.`
              : `The assistant can suggest destinations for ${senders(summary.unsuggested)}. You still decide.`}
          </span>
          {props.canSuggest && summary.unsuggested > 0 ? (
            <Button className="h-7 px-2 text-xs" disabled={props.busy} onClick={props.onSuggest}>
              Suggest destinations
            </Button>
          ) : null}
          {summary.proposals > 0 ? (
            <Button
              variant="primary"
              className="h-7 px-2 text-xs"
              disabled={props.busy}
              onClick={props.onApplyAll}
            >
              Apply all {summary.proposals}
            </Button>
          ) : null}
        </div>
      ) : null}
      {props.error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {props.error}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Senders</h3>
        <label className="relative">
          <span className="sr-only">Search senders</span>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" />
          <Input
            type="search"
            placeholder="Search by name or address"
            className="w-full pl-8"
            value={props.query}
            onChange={(event) => props.onQuery(event.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter senders">
          {filters.map((filter) => (
            <button
              key={filter.id ?? "all"}
              type="button"
              aria-pressed={props.filter === filter.id}
              className={chipClass(props.filter === filter.id)}
              onClick={() => props.onFilter(filter.id)}
            >
              {filter.label}
            </button>
          ))}
        </div>
        {props.list === null ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : props.list.senders.length === 0 ? (
          <p className="text-sm text-muted">No senders match.</p>
        ) : (
          <>
            <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
              {props.list.senders.map((sender) => (
                <SenderRow
                  key={sender.address}
                  sender={sender}
                  screenerOn={props.screenerOn}
                  onSetDestination={(destination) =>
                    props.onSetDestination(sender.address, destination)
                  }
                  onSetNotify={(notify) => props.onSetNotify(sender.address, notify)}
                  onDecide={(decision) => props.onDecide(sender.address, decision)}
                />
              ))}
            </ul>
            {props.list.total > props.list.senders.length ? (
              <p className="text-xs text-muted">
                Showing {props.list.senders.length} of {props.list.total}. Search to narrow the
                list.
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

const PAGE = 100;

export const listInput = (query: string, filter: SenderFilter): SenderListInput => ({
  limit: PAGE,
  ...(query.trim() === "" ? {} : { query: query.trim() }),
  ...(filter === null
    ? {}
    : filter === "proposals"
      ? { proposals: true }
      : { destination: filter }),
});

export function DestinationsSection() {
  const summary = AsyncResult.getOrElse(useAtomValue(destinationSummaryAtom), () => null);
  const screenerOn =
    AsyncResult.getOrElse(useAtomValue(settingsAtom), () => null)?.screener.enabled ?? false;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SenderFilter>(null);
  const list = AsyncResult.getOrElse(
    useAtomValue(senderListAtom(senderListKey(listInput(query, filter)))),
    () => null,
  );
  const provider = useDefaultProvider();
  const setDestination = useAtomSet(setDestinationAtom, { mode: "promiseExit" });
  const setNotify = useAtomSet(setNotifyAtom, { mode: "promiseExit" });
  const decide = useAtomSet(decideSendersAtom, { mode: "promiseExit" });
  const suggest = useAtomSet(suggestDestinationsAtom, { mode: "promiseExit" });
  const applyAll = useAtomSet(applySuggestionsAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async <A,>(
    effect: () => Promise<Exit.Exit<A, { readonly message: string }>>,
    fallback: string,
  ) => {
    setBusy(true);
    setError(null);
    const exit = await effect();
    setBusy(false);
    if (Exit.isFailure(exit)) {
      const failure = Cause.findErrorOption(exit.cause);
      setError(failure._tag === "Some" ? failure.value.message : fallback);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <details
        open={window.location.hash === "#/settings/screener"}
        className="space-y-3 rounded-lg border border-border p-3"
      >
        <summary className="cursor-pointer text-sm font-medium">
          Screen first-time senders{" "}
          <span className="float-right text-xs text-muted">{screenerOn ? "On" : "Off"}</span>
        </summary>
        <ScreenerSection />
      </details>
      <DestinationsForm
        summary={summary}
        list={list}
        query={query}
        filter={
          filter === "proposals" && summary !== null && summary.proposals === 0 ? null : filter
        }
        screenerOn={screenerOn}
        canSuggest={provider !== null}
        busy={busy}
        error={error}
        onQuery={setQuery}
        onFilter={setFilter}
        onSuggest={() => {
          if (provider === null) return;
          void run(
            () => suggest({ payload: { provider }, reactivityKeys: destinationChangeKeys }),
            "Suggestions failed",
          );
        }}
        onApplyAll={() =>
          void run(
            () => applyAll({ payload: undefined, reactivityKeys: destinationChangeKeys }),
            "Could not apply the suggestions",
          )
        }
        onSetDestination={(address, destination) =>
          void run(
            () =>
              setDestination({
                payload: { addresses: [address], destination },
                reactivityKeys: destinationChangeKeys,
              }),
            "Could not change the destination",
          )
        }
        onSetNotify={(address, notify) =>
          void run(
            () =>
              setNotify({ payload: { addresses: [address], notify }, reactivityKeys: senderKeys }),
            "Could not change the notifications",
          )
        }
        onDecide={(address, decision) =>
          void run(
            () =>
              decide({ payload: { addresses: [address], decision }, reactivityKeys: decisionKeys }),
            "Could not save the decision",
          )
        }
      />
    </div>
  );
}
