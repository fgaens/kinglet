import { RegistryProvider, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DeviceSession } from "@kinglet/contracts";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useHomeScreenWorker } from "../../hooks/useHomeScreen.ts";
import {
  currentPlatform,
  defaultDeviceName,
  forgetDevice,
  installHint,
  type Platform,
} from "../../lib/homeScreen.ts";
import { connectionStateAtom, deviceSessionAtom } from "../../rpc/client.ts";
import type { DeviceApi, Listener } from "../../rpc/device.ts";
import { Button } from "../ui/Button.tsx";
import { LinkDeviceScreen } from "./LinkDeviceScreen.tsx";
import { UnreachableScreen } from "./UnreachableScreen.tsx";

export type RemoteView = Exclude<Listener, { readonly _tag: "administrative" }>;

const remoteView = (listener: Listener): RemoteView =>
  listener._tag === "administrative" ? { _tag: "unavailable" } : listener;

const reloadPage = () => window.location.reload();

export const UPDATE_READY_TEXT = "Update ready";

function UpdateBanner(props: { readonly onReload: () => void }) {
  return (
    <div
      role="status"
      data-banner="update"
      className="fixed inset-x-0 top-0 z-[60] border-b border-border bg-surface pt-safe px-safe text-sm"
    >
      <div className="flex min-h-11 items-center gap-1 px-4">
        <span className="min-w-0 flex-1 truncate">{`${UPDATE_READY_TEXT} · `}</span>
        <Button
          variant="ghost"
          className="-mr-2 shrink-0 px-2 text-accent"
          onClick={props.onReload}
        >
          Reload
        </Button>
      </div>
    </div>
  );
}

export function LinkedApp(props: {
  readonly session: DeviceSession;
  readonly api: DeviceApi;
  readonly detect: () => Promise<Listener>;
  readonly onView: (view: RemoteView) => void;
  readonly platform: Platform;
  readonly reload: () => void;
  readonly children: ReactNode;
}) {
  const connection = useAtomValue(connectionStateAtom);
  const setSession = useAtomSet(deviceSessionAtom);
  const connectedBefore = useRef(false);
  const { api, detect, onView, session } = props;

  const refresh = useCallback(() => {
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
  }, [detect, onView, session.device.id, setSession]);

  const current = useAtomValue(deviceSessionAtom) ?? session;
  const updateReady = useHomeScreenWorker({
    session: current,
    platform: props.platform,
    reload: props.reload,
    refresh,
  });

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
    return refresh();
  }, [connection, refresh]);

  return (
    <>
      {props.children}
      {updateReady ? <UpdateBanner onReload={props.reload} /> : null}
    </>
  );
}

export function RemoteRoot(props: {
  readonly initial: RemoteView;
  readonly api: DeviceApi;
  readonly detect: () => Promise<Listener>;
  readonly app: ReactNode;
  readonly platform?: Platform;
  readonly reload?: () => void;
}) {
  const [view, setView] = useState<RemoteView>(props.initial);
  const [platform] = useState(() => props.platform ?? currentPlatform());
  const reload = props.reload ?? reloadPage;
  const unlinked = view._tag === "unlinked";

  useEffect(() => {
    if (unlinked) void forgetDevice();
  }, [unlinked]);

  const retry = async () => setView(remoteView(await props.detect()));

  switch (view._tag) {
    case "linked":
      return (
        <RegistryProvider
          key={view.session.device.id}
          initialValues={[[deviceSessionAtom, view.session]]}
        >
          <LinkedApp
            session={view.session}
            api={props.api}
            detect={props.detect}
            onView={setView}
            platform={platform}
            reload={reload}
          >
            {props.app}
          </LinkedApp>
        </RegistryProvider>
      );
    case "unlinked":
      return (
        <LinkDeviceScreen
          api={props.api}
          defaultName={defaultDeviceName(platform)}
          hint={installHint(platform)}
          replaced={view.reason === "replaced"}
          onLinked={(linked) => setView({ _tag: "linked", session: linked })}
        />
      );
    case "unavailable":
      return (
        <UnreachableScreen
          reason={view.reason}
          checkAtOnce={view.cached === true}
          onRetry={retry}
        />
      );
  }
}
