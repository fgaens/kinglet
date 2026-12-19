import { RegistryProvider, useAtomSet, useAtomValue } from "@effect/atom-react";
import { describeUserAgent, type DeviceSession } from "@kinglet/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { forgetHost } from "../../lib/connection.ts";
import { connectionStateAtom, deviceSessionAtom } from "../../rpc/client.ts";
import type { DeviceApi, Listener } from "../../rpc/device.ts";
import { Button } from "../ui/Button.tsx";
import { LinkDeviceScreen } from "./LinkDeviceScreen.tsx";

export type RemoteView = Exclude<Listener, { readonly _tag: "administrative" }>;

const remoteView = (listener: Listener): RemoteView =>
  listener._tag === "administrative" ? { _tag: "unavailable" } : listener;

export function LinkedApp(props: {
  readonly session: DeviceSession;
  readonly api: DeviceApi;
  readonly detect: () => Promise<Listener>;
  readonly onView: (view: RemoteView) => void;
  readonly children: ReactNode;
}) {
  const connection = useAtomValue(connectionStateAtom);
  const setSession = useAtomSet(deviceSessionAtom);
  const connectedBefore = useRef(false);
  const { api, detect, onView, session } = props;

  useEffect(() => {
    if (!session.renew) return;
    let stopped = false;
    void api.renew().then((renewed) => {
      if (!stopped && renewed !== null) setSession(renewed);
    });
    return () => {
      stopped = true;
    };
  }, [api, session, setSession]);

  useEffect(() => {
    if (connection === "connected" && !connectedBefore.current) {
      connectedBefore.current = true;
      return;
    }
    if (connection !== "connected" && connection !== "signedOut") return;
    let stopped = false;
    void detect().then((next) => {
      if (stopped) return;
      if (next._tag === "linked" && next.session.device.id === session.device.id)
        setSession(next.session);
      else if (next._tag !== "unavailable") onView(remoteView(next));
    });
    return () => {
      stopped = true;
    };
  }, [connection, detect, onView, session.device.id, setSession]);

  return props.children;
}

export function RemoteRoot(props: {
  readonly initial: RemoteView;
  readonly api: DeviceApi;
  readonly detect: () => Promise<Listener>;
  readonly app: ReactNode;
}) {
  const [view, setView] = useState<RemoteView>(props.initial);
  const unlinked = view._tag === "unlinked";

  useEffect(() => {
    if (unlinked) forgetHost();
  }, [unlinked]);

  const retry = async () => setView(remoteView(await props.detect()));

  switch (view._tag) {
    case "linked":
      return (
        <RegistryProvider
          key={view.session.device.id}
          initialValues={[[deviceSessionAtom, view.session]]}
        >
          <LinkedApp session={view.session} api={props.api} detect={props.detect} onView={setView}>
            {props.app}
          </LinkedApp>
        </RegistryProvider>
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
