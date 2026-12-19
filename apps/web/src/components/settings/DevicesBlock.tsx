import { useAtomMount, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DEVICE_PERMISSION_LABELS,
  describeUserAgent,
  isPairingCode,
  PAIRING_CODE_LENGTH,
  type Device,
  type DeviceId,
  type DevicePermission,
  type DeviceSession,
  type PairingMatch,
} from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { useState, type ReactNode } from "react";
import { useNow } from "../../hooks/useNow.ts";
import { durationLabel } from "../../lib/environment.ts";
import { formatFullDate } from "../../lib/format.ts";
import { forgetDevice } from "../../lib/homeScreen.ts";
import { makeDeviceApi } from "../../rpc/device.ts";
import {
  approveDeviceAtom,
  denyDeviceAtom,
  deviceSessionAtom,
  devicesAtom,
  devicesEventsAtom,
  matchDeviceAtom,
  pairingAtom,
  pairingViewAtom,
  revokeDeviceAtom,
  setDevicePermissionsAtom,
  type PairingView,
} from "../../state/devices.ts";
import { remoteAccessAtom } from "../../state/remoteAccess.ts";
import { Button } from "../ui/Button.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Input } from "../ui/Field.tsx";
import { Switch } from "../ui/Switch.tsx";

export const REVOKE_TEXT =
  "It can no longer read or send mail through Kinglet. Revoking cannot remove what the device already downloaded or showed.";

export const permissionsLabel = (permissions: ReadonlyArray<DevicePermission>) =>
  permissions.map((permission) => DEVICE_PERMISSION_LABELS[permission]).join(", ");

export const sinceLabel = (iso: string | null, now: Date) => {
  if (iso === null) return "never";
  return now.getTime() - Date.parse(iso) < 60_000 ? "just now" : `${durationLabel(iso, now)} ago`;
};

const closedText: Record<"timeout" | "attempts" | "replaced", string> = {
  timeout: "Link a device closed after 5 minutes. Open it again to link a device.",
  attempts: "Link a device closed after 5 wrong codes. Open it again to link a device.",
  replaced: "Link a device was opened again in another window.",
};

const remaining = (closesAt: string, now: Date) => {
  const seconds = Math.max(0, Math.ceil((Date.parse(closesAt) - now.getTime()) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const messageOf = (cause: Cause.Cause<unknown>, fallback: string) => {
  const failure = Cause.findErrorOption(cause);
  return failure._tag === "Some" &&
    typeof failure.value === "object" &&
    failure.value !== null &&
    "message" in failure.value
    ? String(failure.value.message)
    : fallback;
};

function Detail(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2">
      <dt className="text-sm text-muted">{props.label}</dt>
      <dd className="min-w-0 text-sm break-words">{props.children}</dd>
    </div>
  );
}

export function MatchedRequest(props: {
  readonly match: PairingMatch;
  readonly busy: boolean;
  readonly onApprove: (assistant: boolean) => void;
  readonly onDeny: () => void;
}) {
  const [assistant, setAssistant] = useState(false);
  const { match } = props;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">Check that this is the device you are linking.</p>
      <dl className="divide-y divide-border rounded-lg border border-border bg-surface">
        <Detail label="Name">
          <span className="font-medium">{match.name}</span>
        </Detail>
        <Detail label="Browser">{describeUserAgent(match.userAgent)}</Detail>
        {match.login === null ? null : <Detail label="Tailnet login">{match.login}</Detail>}
        {match.address === null ? null : <Detail label="Address">{match.address}</Detail>}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span id="link-assistant-label" className="text-sm font-medium">
            Use the assistant
          </span>
          <span id="link-assistant-hint" className="text-sm text-muted">
            Lets this device start agent conversations and drafts on this computer's subscription.
          </span>
        </div>
        <Switch
          id="link-assistant"
          checked={assistant}
          disabled={props.busy}
          aria-labelledby="link-assistant-label"
          aria-describedby="link-assistant-hint"
          onCheckedChange={setAssistant}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={props.busy} onClick={props.onDeny}>
          Deny
        </Button>
        <Button variant="primary" disabled={props.busy} onClick={() => props.onApprove(assistant)}>
          {props.busy ? "Linking…" : "Confirm"}
        </Button>
      </div>
    </div>
  );
}

export function LinkDevicePanel(props: {
  readonly view: PairingView;
  readonly now: Date;
  readonly match: PairingMatch | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onFind: (code: string) => void;
  readonly onApprove: (assistant: boolean) => void;
  readonly onDeny: () => void;
}) {
  const [code, setCode] = useState("");
  const { view } = props;
  if (view._tag === "opening") return <p className="text-sm text-muted">Opening…</p>;
  if (view._tag === "failed" || view._tag === "closed") {
    return (
      <p className="text-sm text-danger" role="alert">
        {view._tag === "failed" ? view.message : closedText[view.reason]}
      </p>
    );
  }
  const error =
    props.error === null ? null : (
      <p className="text-sm text-danger" role="alert">
        {props.error}
      </p>
    );
  if (props.match !== null) {
    return (
      <div className="flex flex-col gap-3">
        {error}
        <MatchedRequest
          match={props.match}
          busy={props.busy}
          onApprove={props.onApprove}
          onDeny={props.onDeny}
        />
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (isPairingCode(code) && !props.busy) props.onFind(code);
      }}
    >
      <p className="text-sm text-muted" role="status">
        On the other device, open this host's remote address and choose Request access. Pairing
        stays open for {remaining(view.closesAt, props.now)}.
      </p>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Code shown on the device</span>
        <Input
          id="link-code"
          className="w-full min-w-0 font-mono text-base tracking-widest tabular-nums"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={PAIRING_CODE_LENGTH}
          placeholder="000000"
          value={code}
          disabled={props.busy}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
        />
      </label>
      {error}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={!isPairingCode(code) || props.busy}>
          {props.busy ? "Looking…" : "Continue"}
        </Button>
      </div>
    </form>
  );
}

function LinkDeviceSession(props: { readonly onDone: () => void }) {
  useAtomMount(pairingAtom);
  const view = useAtomValue(pairingViewAtom);
  const find = useAtomSet(matchDeviceAtom, { mode: "promiseExit" });
  const approve = useAtomSet(approveDeviceAtom, { mode: "promiseExit" });
  const deny = useAtomSet(denyDeviceAtom, { mode: "promiseExit" });
  const now = useNow(1_000);
  const [match, setMatch] = useState<PairingMatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFind = async (code: string) => {
    setBusy(true);
    const exit = await find({ payload: { code } });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      setMatch(exit.value);
      setError(null);
    } else setError(messageOf(exit.cause, "Could not check the code"));
  };

  const onApprove = async (assistant: boolean) => {
    if (match === null) return;
    setBusy(true);
    const exit = await approve({ payload: { requestId: match.requestId, assistant } });
    setBusy(false);
    if (Exit.isSuccess(exit)) props.onDone();
    else setError(messageOf(exit.cause, "Could not link the device"));
  };

  const onDeny = async () => {
    if (match === null) return;
    setBusy(true);
    await deny({ payload: { requestId: match.requestId } });
    setBusy(false);
    setMatch(null);
    setError(null);
  };

  return (
    <LinkDevicePanel
      view={view}
      now={now}
      match={match}
      busy={busy}
      error={error}
      onFind={(code) => void onFind(code)}
      onApprove={(assistant) => void onApprove(assistant)}
      onDeny={() => void onDeny()}
    />
  );
}

export function DeviceRow(props: {
  readonly device: Device;
  readonly now: Date;
  readonly busy: boolean;
  readonly onAssistant: (on: boolean) => void;
  readonly onRevoke: () => void;
}) {
  const { device } = props;
  const switchId = `device-assistant-${device.id}`;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <span className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{device.name}</span>
        <span className="text-xs break-words text-muted">
          {permissionsLabel(device.permissions)} ·{" "}
          <span title={`Paired ${formatFullDate(device.pairedAt)}`}>
            {device.collectedAt === null
              ? "waiting to connect"
              : `paired ${sinceLabel(device.pairedAt, props.now)}`}
          </span>{" "}
          · last used {sinceLabel(device.lastUsedAt, props.now)}
        </span>
      </span>
      <span className="flex items-center gap-2">
        <span id={switchId} className="text-xs text-muted">
          Assistant
        </span>
        <Switch
          checked={device.permissions.includes("assistant")}
          disabled={props.busy}
          aria-labelledby={switchId}
          onCheckedChange={props.onAssistant}
        />
      </span>
      <Button aria-label={`Revoke ${device.name}`} disabled={props.busy} onClick={props.onRevoke}>
        Revoke
      </Button>
    </li>
  );
}

export function DevicesContent(props: {
  readonly devices: ReadonlyArray<Device> | null;
  readonly now: Date;
  readonly busy: boolean;
  readonly error: string | null;
  readonly linkProblem: string | null;
  readonly onLink: () => void;
  readonly onAssistant: (id: DeviceId, on: boolean) => void;
  readonly onRevoke: (device: Device) => void;
}) {
  const { devices } = props;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="devices-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 id="devices-title" className="text-sm font-semibold">
          Devices
        </h3>
        <Button disabled={props.linkProblem !== null} onClick={props.onLink}>
          Link a device
        </Button>
      </div>
      {props.linkProblem === null ? null : (
        <p className="text-sm text-muted">{props.linkProblem}</p>
      )}
      {props.error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {props.error}
        </p>
      )}
      {devices === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : devices.length === 0 ? (
        <p className="text-sm text-muted">No device is linked.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
          {devices.map((device) => (
            <DeviceRow
              key={device.id}
              device={device}
              now={props.now}
              busy={props.busy}
              onAssistant={(on) => props.onAssistant(device.id, on)}
              onRevoke={() => props.onRevoke(device)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function ThisDevice(props: {
  readonly session: DeviceSession;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onSignOut: () => void;
}) {
  const { device } = props.session;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="devices-title">
      <h3 id="devices-title" className="text-sm font-semibold">
        Devices
      </h3>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-surface-raised px-4 py-3">
        <span className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
          <span className="truncate text-sm font-medium">{device.name}</span>
          <span className="text-xs text-muted">
            This device · {permissionsLabel(device.permissions)}
          </span>
        </span>
        <Button disabled={props.busy} onClick={props.onSignOut}>
          Sign out
        </Button>
      </div>
      {props.error === null ? null : (
        <p className="text-sm text-danger" role="alert">
          {props.error}
        </p>
      )}
    </section>
  );
}

export function ThisDeviceBlock(props: {
  readonly session: DeviceSession;
  readonly signOut: () => Promise<boolean>;
  readonly onSignedOut: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onSignOut = async () => {
    setBusy(true);
    const done = await props.signOut();
    setBusy(false);
    if (done) {
      await forgetDevice();
      props.onSignedOut();
    } else setError("Could not sign out. Try again.");
  };
  return (
    <ThisDevice
      session={props.session}
      busy={busy}
      error={error}
      onSignOut={() => void onSignOut()}
    />
  );
}

function HostDevicesBlock() {
  useAtomMount(devicesEventsAtom);
  const devices = useAtomValue(devicesAtom);
  const remote = useAtomValue(remoteAccessAtom);
  const setPermissions = useAtomSet(setDevicePermissionsAtom, { mode: "promiseExit" });
  const revoke = useAtomSet(revokeDeviceAtom, { mode: "promiseExit" });
  const now = useNow(60_000);
  const [linking, setLinking] = useState(false);
  const [revoking, setRevoking] = useState<Device | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linkProblem =
    remote?.setting?.enabled === true && remote.unavailable === null
      ? null
      : "Turn on remote access to link a device.";

  const onAssistant = async (deviceId: DeviceId, assistant: boolean) => {
    setBusy(true);
    const exit = await setPermissions({ payload: { deviceId, assistant } });
    setBusy(false);
    setError(Exit.isSuccess(exit) ? null : messageOf(exit.cause, "Could not change the device"));
  };

  return (
    <>
      <DevicesContent
        devices={devices}
        now={now}
        busy={busy}
        error={error}
        linkProblem={linkProblem}
        onLink={() => setLinking(true)}
        onAssistant={(id, on) => void onAssistant(id, on)}
        onRevoke={setRevoking}
      />
      <Dialog
        open={linking}
        onOpenChange={setLinking}
        title="Link a device"
        description="Type the code that the new device shows."
      >
        {linking ? <LinkDeviceSession onDone={() => setLinking(false)} /> : null}
      </Dialog>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={revoking === null ? "Revoke device" : `Revoke ${revoking.name}?`}
        description={REVOKE_TEXT}
        confirmLabel="Revoke"
        onConfirm={async () => {
          if (revoking === null) return null;
          const exit = await revoke({ payload: { deviceId: revoking.id } });
          return Exit.isSuccess(exit) ? null : "Could not revoke the device";
        }}
      />
    </>
  );
}

export function DevicesBlock() {
  const session = useAtomValue(deviceSessionAtom);
  return session === null ? (
    <HostDevicesBlock />
  ) : (
    <ThisDeviceBlock
      session={session}
      signOut={makeDeviceApi().signOut}
      onSignedOut={() => window.location.assign("/")}
    />
  );
}
