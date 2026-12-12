import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  busiestWindow,
  describePace,
  formatResetsIn,
  usagePace,
  usageTone,
  type ProviderUsage,
  type UsageTone,
  type UsageWindow,
} from "@kinglet/contracts";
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

const paceText = (window: UsageWindow, now: Date) => {
  const pace = usagePace(window, now);
  return pace === null ? null : describePace(pace, now);
};

const windowSummary = (window: UsageWindow, now: Date) =>
  [
    `${window.label} ${percent(window.usedPercent)}`,
    paceText(window, now),
    formatResetsIn(window.resetsAt, now),
  ]
    .filter((part) => part !== null)
    .join(" · ");

const runsOutEarly = (windows: ReadonlyArray<UsageWindow>, now: Date) =>
  windows.some((window) => usagePace(window, now)?.runsOutAt != null);

const meterTone = (windows: ReadonlyArray<UsageWindow>, window: UsageWindow, now: Date) => {
  const tone = usageTone(window.usedPercent);
  return tone === "ok" && runsOutEarly(windows, now) ? "warn" : tone;
};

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
        const tone = meterTone(entry.windows, window, now);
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
  const pace = usagePace(window, props.now);
  const details = [
    pace === null ? null : describePace(pace, props.now),
    formatResetsIn(window.resetsAt, props.now),
  ].filter((part) => part !== null);
  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="flex-1">{window.label}</span>
        <span className={`tabular-nums ${toneText[tone]}`}>{percent(window.usedPercent)}</span>
      </div>
      <div className="relative h-1.5 rounded-full bg-border">
        <div
          className={`h-full rounded-full ${toneBar[tone]}`}
          style={{ width: `${window.usedPercent}%` }}
        />
        {pace === null ? null : (
          <div
            aria-hidden
            title="Even pace"
            className="absolute -top-0.5 h-2.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground/70"
            style={{ left: `${pace.expectedPercent}%` }}
          />
        )}
      </div>
      {details.length === 0 ? null : (
        <span className={`text-[11px] ${pace?.runsOutAt != null ? "text-warning" : "text-muted"}`}>
          {details.join(" · ")}
        </span>
      )}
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
