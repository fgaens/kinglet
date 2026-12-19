import { DEVICE_NAME_MAX, deviceNameProblem, type DeviceSession } from "@kinglet/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { INSTALL_HINTS, type InstallHint } from "../../lib/homeScreen.ts";
import type { DeviceApi } from "../../rpc/device.ts";
import { Button } from "../ui/Button.tsx";
import { Input } from "../ui/Field.tsx";

export const POLL_MS = 2_000;

export type LinkPhase =
  | { readonly _tag: "form"; readonly problem: string | null }
  | { readonly _tag: "waiting"; readonly code: string; readonly expiresAt: number }
  | { readonly _tag: "denied"; readonly message: string }
  | { readonly _tag: "expired" };

export const DENIED_TEXT = "The host denied this request or closed Link a device.";
export const EXPIRED_TEXT = "This request expired before the host approved it.";
export const REPLACED_TEXT =
  "Another Kinglet app on this device renewed this link. Link this app on its own.";
export const LINK_HERE_TEXT = "Link in this browser instead";

export function LinkScreenFrame(props: { readonly children: ReactNode }) {
  return (
    <main className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-background p-6">
      <div className="flex w-full max-w-md min-w-0 flex-col gap-4">
        <h1 className="text-lg font-semibold">Link this device</h1>
        {props.children}
      </div>
    </main>
  );
}

const remaining = (expiresAt: number, now: number) => {
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

function ReplacedNotice(props: { readonly replaced: boolean }) {
  return props.replaced ? (
    <p className="text-sm" role="alert">
      {REPLACED_TEXT}
    </p>
  ) : null;
}

export function LinkDeviceContent(props: {
  readonly phase: LinkPhase;
  readonly hint: InstallHint | null;
  readonly replaced: boolean;
  readonly name: string;
  readonly busy: boolean;
  readonly now: number;
  readonly onName: (name: string) => void;
  readonly onRequest: () => void;
  readonly onRestart: () => void;
  readonly onLinkHere: () => void;
}) {
  const { phase } = props;
  if (props.hint !== null && phase._tag === "form") {
    return (
      <LinkScreenFrame>
        <ReplacedNotice replaced={props.replaced} />
        <p className="text-sm" role="note">
          {INSTALL_HINTS[props.hint]}
        </p>
        <div>
          <Button variant="ghost" onClick={props.onLinkHere}>
            {LINK_HERE_TEXT}
          </Button>
        </div>
      </LinkScreenFrame>
    );
  }
  if (phase._tag === "waiting") {
    return (
      <LinkScreenFrame>
        <p className="text-sm text-muted">
          On the host, open Settings → Environments, choose Link a device and type this code in
          Kinglet.
        </p>
        <p
          className="font-mono text-4xl font-semibold tracking-[0.3em] tabular-nums"
          aria-label={`Code ${phase.code.split("").join(" ")}`}
        >
          {phase.code}
        </p>
        <p className="text-sm text-muted" role="status">
          Waiting for approval · {remaining(phase.expiresAt, props.now)} left
        </p>
        <div>
          <Button variant="ghost" onClick={props.onRestart}>
            Cancel
          </Button>
        </div>
      </LinkScreenFrame>
    );
  }
  if (phase._tag === "denied" || phase._tag === "expired") {
    return (
      <LinkScreenFrame>
        <p className="text-sm" role="alert">
          {phase._tag === "denied" ? phase.message : EXPIRED_TEXT}
        </p>
        <div>
          <Button variant="primary" onClick={props.onRestart}>
            Try again
          </Button>
        </div>
      </LinkScreenFrame>
    );
  }
  const problem = phase.problem;
  return (
    <LinkScreenFrame>
      <ReplacedNotice replaced={props.replaced} />
      <p className="text-sm text-muted">
        Kinglet runs on another computer. Ask it for access, then type the code that appears here in
        Kinglet on that computer.
      </p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!props.busy) props.onRequest();
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Device name</span>
          <Input
            id="link-device-name"
            className="w-full min-w-0"
            value={props.name}
            maxLength={DEVICE_NAME_MAX * 2}
            disabled={props.busy}
            aria-invalid={problem !== null}
            onChange={(event) => props.onName(event.target.value)}
          />
        </label>
        {problem === null ? null : (
          <p className="text-sm text-danger" role="alert">
            {problem}
          </p>
        )}
        <div>
          <Button type="submit" variant="primary" disabled={props.busy}>
            {props.busy ? "Requesting…" : "Request access"}
          </Button>
        </div>
      </form>
    </LinkScreenFrame>
  );
}

export function LinkDeviceScreen(props: {
  readonly api: DeviceApi;
  readonly defaultName: string;
  readonly hint?: InstallHint | null;
  readonly replaced?: boolean;
  readonly onLinked: (session: DeviceSession) => void;
  readonly pollMs?: number;
}) {
  const [name, setName] = useState(props.defaultName);
  const [hint, setHint] = useState(props.hint ?? null);
  const [phase, setPhase] = useState<LinkPhase>({ _tag: "form", problem: null });
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const linked = useRef(props.onLinked);
  useEffect(() => {
    linked.current = props.onLinked;
  });
  const { api } = props;
  const pollMs = props.pollMs ?? POLL_MS;
  const waiting = phase._tag === "waiting";

  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let checking = false;
    const check = async () => {
      setNow(Date.now());
      if (checking) return;
      checking = true;
      const status = await api.status();
      if (stopped) return;
      if (status === "approved") {
        const answer = await api.collect();
        if (stopped) return;
        if (answer._tag === "linked") linked.current(answer.session);
        else if (answer.problem.reason === "expired") setPhase({ _tag: "expired" });
        else setPhase({ _tag: "denied", message: answer.problem.message });
      } else if (status === "denied") setPhase({ _tag: "denied", message: DENIED_TEXT });
      else if (status === "expired") setPhase({ _tag: "expired" });
      checking = false;
    };
    const timer = setInterval(() => void check(), pollMs);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [api, pollMs, waiting]);

  const onRequest = async () => {
    const problem = deviceNameProblem(name);
    if (problem !== null) {
      setPhase({ _tag: "form", problem });
      return;
    }
    setBusy(true);
    const answer = await api.request(name.trim());
    setBusy(false);
    if (answer._tag === "ticket") {
      setNow(Date.now());
      setPhase({
        _tag: "waiting",
        code: answer.ticket.code,
        expiresAt: Date.now() + answer.ticket.expiresIn * 1000,
      });
    } else setPhase({ _tag: "form", problem: answer.problem.message });
  };

  return (
    <LinkDeviceContent
      phase={phase}
      hint={hint}
      replaced={props.replaced === true}
      name={name}
      busy={busy}
      now={now}
      onName={(value) => {
        setName(value);
        if (phase._tag === "form" && phase.problem !== null)
          setPhase({ _tag: "form", problem: null });
      }}
      onRequest={() => void onRequest()}
      onRestart={() => setPhase({ _tag: "form", problem: null })}
      onLinkHere={() => setHint(null)}
    />
  );
}
