import { useAtomSet } from "@effect/atom-react";
import { describeUserAgent, type DeviceSession } from "@kinglet/contracts";
import { useEffect, useState } from "react";
import type { DeviceApi, Listener } from "../../rpc/device.ts";
import { deviceSessionAtom } from "../../state/devices.ts";
import { ThisDeviceBlock } from "../settings/DevicesBlock.tsx";
import { Button } from "../ui/Button.tsx";
import { LinkDeviceScreen } from "./LinkDeviceScreen.tsx";

export type RemoteView = Exclude<Listener, { readonly _tag: "administrative" }>;

export const NOT_YET_TEXT =
  "This device is linked, but this version of Kinglet does not serve mail to linked devices yet.";

export function LinkedDevice(props: {
  readonly session: DeviceSession;
  readonly api: DeviceApi;
  readonly onSignedOut: () => void;
}) {
  const [session, setSession] = useState(props.session);
  const { api } = props;
  useEffect(() => {
    if (!props.session.renew) return;
    let stopped = false;
    void api.renew().then((renewed) => {
      if (!stopped && renewed !== null) setSession(renewed);
    });
    return () => {
      stopped = true;
    };
  }, [api, props.session]);
  return (
    <main className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-background p-6">
      <div className="flex w-full max-w-md min-w-0 flex-col gap-4">
        <h1 className="text-lg font-semibold">Linked to {session.environment.name}</h1>
        <p className="text-sm text-muted" role="status">
          {NOT_YET_TEXT}
        </p>
        <ThisDeviceBlock session={session} signOut={api.signOut} onSignedOut={props.onSignedOut} />
      </div>
    </main>
  );
}

export function RemoteRoot(props: {
  readonly initial: RemoteView;
  readonly api: DeviceApi;
  readonly detect: () => Promise<Listener>;
}) {
  const [view, setView] = useState<RemoteView>(props.initial);
  const setDevice = useAtomSet(deviceSessionAtom);
  const session = view._tag === "linked" ? view.session : null;

  useEffect(() => setDevice(session), [session, setDevice]);

  const retry = async () => {
    const next = await props.detect();
    setView(next._tag === "administrative" ? { _tag: "unavailable" } : next);
  };

  switch (view._tag) {
    case "linked":
      return (
        <LinkedDevice
          session={view.session}
          api={props.api}
          onSignedOut={() => setView({ _tag: "unlinked" })}
        />
      );
    case "unlinked":
      return (
        <LinkDeviceScreen
          api={props.api}
          defaultName={describeUserAgent(navigator.userAgent)}
          onLinked={(linked) => setView({ _tag: "linked", session: linked })}
        />
      );
    case "unavailable":
      return (
        <main className="fixed inset-0 z-50 grid place-items-center bg-background p-6">
          <div className="flex w-full max-w-md min-w-0 flex-col gap-4">
            <h1 className="text-lg font-semibold">Kinglet is not reachable</h1>
            <p className="text-sm text-muted" role="status">
              The host did not answer. Check that it is running and that remote access is on.
            </p>
            <div>
              <Button variant="primary" onClick={() => void retry()}>
                Try again
              </Button>
            </div>
          </div>
        </main>
      );
  }
}
