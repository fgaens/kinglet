import { useAtomValue } from "@effect/atom-react";
import type { DeviceSession } from "@kinglet/contracts";
import { useEffect, useRef, useState } from "react";
import {
  hasWorker,
  onWorkerChange,
  pageBuild,
  registerWorker,
  workerAllowed,
  type Platform,
} from "../lib/homeScreen.ts";
import { composeAtom } from "../state/mail.ts";
import { focusReplyAtom } from "../state/replyLater.ts";

export function useHomeScreenWorker(input: {
  readonly session: DeviceSession;
  readonly platform: Platform;
  readonly reload: () => void;
  readonly refresh: () => void;
}) {
  const { platform, reload, refresh } = input;
  const allowed = workerAllowed(platform);
  const build = input.session.build ?? null;
  const composing = useAtomValue(composeAtom) !== null;
  const focusing = useAtomValue(focusReplyAtom) !== null;
  const writing = useRef(false);
  const hostBuild = useRef(build);
  const registered = useRef<Promise<ServiceWorkerRegistration | null> | null>(null);
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    writing.current = composing || focusing;
    hostBuild.current = build;
  });

  useEffect(() => {
    if (!allowed) return;
    registered.current = registerWorker();
  }, [allowed]);

  useEffect(() => {
    if (!allowed) return;
    const own = pageBuild();
    if (build === null || own === null || build === own) return;
    void registered.current?.then((registration) => registration?.update()).catch(() => undefined);
  }, [allowed, build]);

  useEffect(() => {
    if (!allowed) return;
    let controlled = hasWorker();
    return onWorkerChange(() => {
      if (!controlled) {
        controlled = true;
        return;
      }
      if (pageBuild() === hostBuild.current) return;
      if (writing.current) setUpdateReady(true);
      else reload();
    });
  }, [allowed, reload]);

  useEffect(() => {
    if (!allowed) return;
    const change = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [allowed, refresh]);

  return updateReady;
}
