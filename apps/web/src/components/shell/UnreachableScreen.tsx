import { useEffect, useRef, useState } from "react";
import { contactTime, readLastHost } from "../../lib/connection.ts";
import { formatFullDate } from "../../lib/format.ts";
import type { UnreachableReason } from "../../worker/serviceWorker.ts";
import { Button } from "../ui/Button.tsx";

export const RETRY_EVERY_MS = 30_000;

export const UNREACHABLE_TITLE = "Kinglet is not reachable";

export const reasonText = (reason: UnreachableReason | undefined, host: string) => {
  if (reason === undefined) return `No answer from ${host}.`;
  switch (reason._tag) {
    case "network":
      return `No connection to ${host}.`;
    case "timeout":
      return `No answer from ${host} within 4 seconds.`;
    case "status":
      if (reason.status === 502) return `Kinglet is not running on ${host}.`;
      if (reason.status === 503) return `Remote access is off on ${host}.`;
      if (reason.status === 403) return `Kinglet on ${host} refused this address.`;
      return `Unexpected answer from ${host} (${reason.status}).`;
  }
};

export const adviceText = (host: string) =>
  `Check that Tailscale is on and ${host} is awake. If its address changed, open the new address in Safari and add Kinglet again.`;

export const lastContactText = (iso: string, now: Date = new Date()) => {
  const at = new Date(iso);
  return at.toDateString() === now.toDateString()
    ? `Last contact ${contactTime(at.getTime())}`
    : `Last contact ${formatFullDate(iso)}`;
};

export function UnreachableScreen(props: {
  readonly reason: UnreachableReason | undefined;
  readonly checkAtOnce: boolean;
  readonly onRetry: () => Promise<void>;
  readonly retryMs?: number;
}) {
  const [lastHost] = useState(readLastHost);
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  const retry = useRef(props.onRetry);
  const atOnce = useRef(props.checkAtOnce);
  const retryMs = props.retryMs ?? RETRY_EVERY_MS;

  useEffect(() => {
    retry.current = props.onRetry;
  });

  const check = useRef(async () => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    await retry.current();
    busy.current = false;
    if (mounted.current) setChecking(false);
  });

  useEffect(() => {
    mounted.current = true;
    const visible = () => document.visibilityState === "visible";
    const onVisibility = () => {
      if (visible()) void check.current();
    };
    const onOnline = () => void check.current();
    if (atOnce.current) void check.current();
    const timer = setInterval(() => {
      if (visible()) void check.current();
    }, retryMs);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [retryMs]);

  const host = lastHost !== null && lastHost.hostName !== "" ? lastHost : null;
  const name = host?.hostName ?? "the host";
  return (
    <main className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-background p-6">
      <div className="flex w-full max-w-md min-w-0 flex-col gap-4">
        <h1 className="text-lg font-semibold">{UNREACHABLE_TITLE}</h1>
        {host === null ? null : (
          <p className="text-sm">
            <span className="font-medium">{host.hostName}</span>
            <span className="text-muted"> · {lastContactText(host.lastContact)}</span>
          </p>
        )}
        <p className="text-sm text-muted" role="status">
          {reasonText(props.reason, name)} {adviceText(name)}
        </p>
        <div>
          <Button variant="primary" disabled={checking} onClick={() => void check.current()}>
            {checking ? "Checking…" : "Retry"}
          </Button>
        </div>
      </div>
    </main>
  );
}
