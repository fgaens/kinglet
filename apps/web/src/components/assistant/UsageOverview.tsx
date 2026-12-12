import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  busiestWindow,
  formatResetsIn,
  usageTone,
  type ProviderUsage,
  type UsageTone,
  type UsageWindow,
} from "@nai/contracts";
import { Gauge, RefreshCw } from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { refreshUsageAtom, usageAtom, usageOpenAtom } from "../../state/agents.ts";
import { useNow } from "../../hooks/useNow.ts";
import { IconButton } from "../ui/Button.tsx";

const providerLabel = (usage: ProviderUsage) => (usage.provider === "claude" ? "Claude" : "Codex");

const toneBar: Record<UsageTone, string> = {
  ok: "bg-accent",
  warn: "bg-warning",
  critical: "bg-danger",
};

const toneText: Record<UsageTone, string> = {
  ok: "text-muted",
  warn: "text-warning",
  critical: "text-danger",
};

const percent = (value: number) => `${Math.round(value)}%`;

const windowSummary = (window: UsageWindow, now: Date) =>
  [`${window.label} ${percent(window.usedPercent)}`, formatResetsIn(window.resetsAt, now)]
    .filter((part) => part !== null)
    .join(" · ");

export function UsageMeter() {
  const usage = AsyncResult.getOrElse(useAtomValue(usageAtom), () => []);
  const [open, setOpen] = useAtom(usageOpenAtom);
  const now = useNow(60_000);
  const meters = usage.flatMap((entry) => {
    const window = busiestWindow(entry.windows);
    return window === undefined ? [] : [{ entry, window }];
  });
  if (meters.length === 0) {
    return (
      <IconButton aria-label="Usage limits" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Gauge className="size-4" />
      </IconButton>
    );
  }
  return (
    <button
      type="button"
      aria-label="Usage limits"
      aria-expanded={open}
      className="flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-surface"
      onClick={() => setOpen(!open)}
    >
      {meters.map(({ entry, window }) => {
        const tone = usageTone(window.usedPercent);
        return (
          <span
            key={entry.provider}
            title={`${providerLabel(entry)} · ${windowSummary(window, now)}`}
            className="flex items-center gap-1"
          >
            <span className="text-[10px] font-medium text-muted uppercase">
              {entry.provider === "claude" ? "CL" : "CX"}
            </span>
            <span className="h-1.5 w-8 overflow-hidden rounded-full bg-border">
              <span
                className={`block h-full ${toneBar[tone]}`}
                style={{ width: `${window.usedPercent}%` }}
              />
            </span>
          </span>
        );
      })}
    </button>
  );
}

function WindowRow(props: { readonly window: UsageWindow; readonly now: Date }) {
  const { window } = props;
  const tone = usageTone(window.usedPercent);
  const resets = formatResetsIn(window.resetsAt, props.now);
  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="flex-1">{window.label}</span>
        <span className={`tabular-nums ${toneText[tone]}`}>{percent(window.usedPercent)}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-border">
        <div className={`h-full ${toneBar[tone]}`} style={{ width: `${window.usedPercent}%` }} />
      </div>
      {resets === null ? null : <span className="text-[11px] text-muted">{resets}</span>}
    </li>
  );
}

function ProviderSection(props: { readonly usage: ProviderUsage; readonly now: Date }) {
  const { usage } = props;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2 text-sm">
        <span className="font-medium">{providerLabel(usage)}</span>
        {usage.plan === null ? null : (
          <span className="text-xs text-muted capitalize">{usage.plan}</span>
        )}
      </div>
      {usage.windows.length > 0 ? (
        <ul className="flex flex-col gap-2.5">
          {usage.windows.map((window) => (
            <WindowRow key={window.id} window={window} now={props.now} />
          ))}
        </ul>
      ) : null}
      {usage.unavailable !== null ? (
        <p className="text-xs text-muted">{usage.unavailable}</p>
      ) : usage.checkedAt === null ? (
        <p className="text-xs text-muted">Checking…</p>
      ) : usage.windows.length === 0 ? (
        <p className="text-xs text-muted">No limits reported</p>
      ) : null}
    </section>
  );
}

export function UsageOverview() {
  const usage = AsyncResult.getOrElse(useAtomValue(usageAtom), () => []);
  const refresh = useAtomSet(refreshUsageAtom, { mode: "promiseExit" });
  const [refreshing, setRefreshing] = useState(false);
  const now = useNow(60_000);
  const checked = usage
    .map((entry) => entry.checkedAt)
    .filter((value) => value !== null)
    .toSorted()
    .at(-1);
  return (
    <div className="flex shrink-0 flex-col gap-3 border-b border-border bg-surface/50 px-4 py-3">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-xs font-semibold tracking-wide text-muted uppercase">
          Usage limits
        </h3>
        {checked === undefined ? null : (
          <span className="text-[11px] text-muted">
            {new Date(checked).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        )}
        <IconButton
          aria-label="Refresh usage"
          className="-mr-2"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true);
            await refresh({ payload: undefined });
            setRefreshing(false);
          }}
        >
          <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
        </IconButton>
      </div>
      {usage.map((entry) => (
        <ProviderSection key={entry.provider} usage={entry} now={now} />
      ))}
    </div>
  );
}
