import { useAtomMount, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  parseRemoteAddress,
  REMOTE_ACCESS_DEFAULT_PORT,
  remotePortProblem,
  tailscaleServeCommand,
  tailscaleServeOffCommand,
  type RemoteAccess,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { useState } from "react";
import {
  checkRemoteRouteAtom,
  dismissRemoteMovedAtom,
  remoteAccessAtom,
  remoteAccessEventsAtom,
  removeRemoteAccessAtom,
  turnOffRemoteAccessAtom,
  turnOnRemoteAccessAtom,
} from "../../state/remoteAccess.ts";
import { Button } from "../ui/Button.tsx";
import { Input } from "../ui/Field.tsx";
import { Switch } from "../ui/Switch.tsx";
import { Snippet } from "./AgentAccessSection.tsx";

export const unavailableText: Record<NonNullable<RemoteAccess["unavailable"]>, string> = {
  noInstance:
    "Remote access is not available because this computer's hardware identifier could not be read.",
  exposed:
    "Remote access needs a loopback-only server. This server listens beyond this computer, so remote access stays off.",
};

export const MOVED_TEXT =
  "Remote access was turned off and the devices were removed because the profile moved to another computer.";

export const FUNNEL_TEXT =
  "Funnel is on. Kinglet refuses requests from the public internet, so turn Funnel off for this address.";

const listenerProblem = (remote: RemoteAccess) => {
  const port = remote.setting?.port;
  switch (remote.listener._tag) {
    case "portInUse":
      return `Port ${port} is in use by another program. Free it, then turn remote access off and on again.`;
    case "failed":
      return `Kinglet could not listen on port ${port}: ${remote.listener.message}`;
    default:
      return null;
  }
};

function RouteState(props: {
  readonly remote: RemoteAccess;
  readonly checking: boolean;
  readonly onCheck: () => void;
}) {
  const { route } = props.remote;
  const text = props.checking
    ? "Checking the route…"
    : route._tag === "reachable"
      ? "The address reaches this host."
      : route._tag === "unreachable"
        ? "The route is not reachable yet."
        : "The route has not been checked yet.";
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          role="status"
          className={`text-sm ${route._tag === "reachable" && !props.checking ? "text-success" : "text-muted"}`}
        >
          {text}
        </span>
        {route._tag === "unreachable" && !props.checking ? (
          <span className="text-xs break-words text-muted">{route.message}</span>
        ) : null}
      </div>
      <Button disabled={props.checking} onClick={props.onCheck}>
        Check again
      </Button>
    </div>
  );
}

export function RemoteAccessContent(props: {
  readonly remote: RemoteAccess | null;
  readonly busy: boolean;
  readonly checking: boolean;
  readonly error: string | null;
  readonly onTurnOn: (url: string, port: number) => void;
  readonly onTurnOff: () => void;
  readonly onRemove: () => void;
  readonly onCheck: () => void;
  readonly onDismissMoved: () => void;
}) {
  const { remote } = props;
  const [url, setUrl] = useState(remote?.setting?.url ?? "");
  const [port, setPort] = useState(String(remote?.setting?.port ?? REMOTE_ACCESS_DEFAULT_PORT));
  const [problem, setProblem] = useState<string | null>(null);
  if (remote === null) return <p className="text-sm text-muted">Loading…</p>;
  const { setting } = remote;
  const on = setting?.enabled === true;
  const locked = remote.unavailable !== null && !on;
  const listening = listenerProblem(remote);
  const message = problem ?? props.error;

  const toggle = (checked: boolean) => {
    if (!checked) {
      props.onTurnOff();
      return;
    }
    const address = parseRemoteAddress(url);
    const portNumber = Number(port);
    const portProblem = remotePortProblem(portNumber);
    if (typeof address === "string") setProblem(address);
    else if (portProblem !== null) setProblem(portProblem);
    else {
      setProblem(null);
      props.onTurnOn(address.origin, portNumber);
    }
  };

  return (
    <section className="flex flex-col gap-2" aria-labelledby="remote-access-title">
      <h3 id="remote-access-title" className="text-sm font-semibold">
        Remote access
      </h3>
      {remote.moved ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-warning/40 bg-surface-raised px-4 py-3">
          <p className="min-w-0 flex-1 text-sm" role="status">
            {MOVED_TEXT}
          </p>
          <Button disabled={props.busy} onClick={props.onDismissMoved}>
            OK
          </Button>
        </div>
      ) : null}
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface-raised px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span id="remote-access-label" className="text-sm font-medium">
              Use Kinglet from another device
            </span>
            <span id="remote-access-hint" className="text-sm text-muted">
              Through one private HTTPS address, such as a Tailscale Serve name. Kinglet never
              changes your network.
            </span>
          </div>
          <Switch
            id="remote-access-switch"
            checked={on}
            disabled={props.busy || locked}
            aria-labelledby="remote-access-label"
            aria-describedby="remote-access-hint"
            onCheckedChange={toggle}
          />
        </div>
        {remote.unavailable === null ? null : (
          <p className="text-sm text-warning" role="status">
            {unavailableText[remote.unavailable]}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <label className="flex min-w-0 flex-1 basis-64 flex-col gap-1 text-sm">
            <span className="font-medium">Address</span>
            <Input
              id="remote-access-url"
              className="w-full min-w-0"
              inputMode="url"
              placeholder="https://home-mac.tailnet-example.ts.net"
              value={url}
              disabled={props.busy || on || locked}
              onChange={(event) => {
                setUrl(event.target.value);
                setProblem(null);
              }}
            />
          </label>
          <label className="flex min-w-0 basis-24 flex-col gap-1 text-sm">
            <span className="font-medium">Port</span>
            <Input
              id="remote-access-port"
              className="w-full min-w-0 tabular-nums"
              inputMode="numeric"
              value={port}
              disabled={props.busy || on || locked}
              onChange={(event) => {
                setPort(event.target.value);
                setProblem(null);
              }}
            />
          </label>
        </div>
        {message === null ? null : (
          <p className="text-sm text-danger" role="alert">
            {message}
          </p>
        )}
        {setting !== null && on ? (
          <>
            {listening === null ? null : (
              <p className="text-sm text-danger" role="alert">
                {listening}
              </p>
            )}
            {remote.funnelSeenAt === null ? null : (
              <p className="text-sm text-danger" role="alert">
                {FUNNEL_TEXT}
              </p>
            )}
            <Snippet
              title="Forward the address with Tailscale Serve"
              text={tailscaleServeCommand(setting.url, setting.port)}
            />
            <RouteState remote={remote} checking={props.checking} onCheck={props.onCheck} />
          </>
        ) : null}
        {setting !== null && !on ? (
          <>
            <Snippet
              title="Remove the Tailscale Serve forwarding"
              text={tailscaleServeOffCommand(setting.url)}
            />
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span className="min-w-0 flex-1 text-sm text-muted">
                Kinglet keeps port {setting.port} while remote access is set up.
              </span>
              <Button disabled={props.busy} onClick={props.onRemove}>
                Remove remote access
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}

const messageOf = (cause: Cause.Cause<unknown>, fallback: string) => {
  const failure = Cause.findErrorOption(cause);
  return failure._tag === "Some" &&
    typeof failure.value === "object" &&
    failure.value !== null &&
    "message" in failure.value
    ? String(failure.value.message)
    : fallback;
};

export function RemoteAccessBlock() {
  useAtomMount(remoteAccessEventsAtom);
  const remote = useAtomValue(remoteAccessAtom);
  const setRemote = useAtomSet(remoteAccessAtom);
  const turnOn = useAtomSet(turnOnRemoteAccessAtom, { mode: "promiseExit" });
  const turnOff = useAtomSet(turnOffRemoteAccessAtom, { mode: "promiseExit" });
  const remove = useAtomSet(removeRemoteAccessAtom, { mode: "promiseExit" });
  const check = useAtomSet(checkRemoteRouteAtom, { mode: "promiseExit" });
  const dismiss = useAtomSet(dismissRemoteMovedAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = (exit: Exit.Exit<RemoteAccess, unknown>, fallback: string) => {
    if (Exit.isSuccess(exit)) {
      setRemote(exit.value);
      setError(null);
      return true;
    }
    setError(messageOf(exit.cause, fallback));
    return false;
  };

  const onCheck = async () => {
    setChecking(true);
    apply(await check({ payload: undefined }), "Could not check the route");
    setChecking(false);
  };

  const run = async (action: () => Promise<Exit.Exit<RemoteAccess, unknown>>, fallback: string) => {
    setBusy(true);
    const ok = apply(await action(), fallback);
    setBusy(false);
    return ok;
  };

  return (
    <RemoteAccessContent
      key={remote === null ? "loading" : "loaded"}
      remote={remote}
      busy={busy}
      checking={checking}
      error={error}
      onTurnOn={(url, port) =>
        void run(() => turnOn({ payload: { url, port } }), "Could not turn on remote access").then(
          (ok) => (ok ? onCheck() : undefined),
        )
      }
      onTurnOff={() => void run(() => turnOff({ payload: undefined }), "Could not turn off")}
      onRemove={() => void run(() => remove({ payload: undefined }), "Could not remove")}
      onCheck={() => void onCheck()}
      onDismissMoved={() => void run(() => dismiss({ payload: undefined }), "Could not dismiss")}
    />
  );
}
