import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useEffect, useRef, useState } from "react";
import {
  forgetHost,
  LAST_HOST_EVERY_MS,
  noticeFor,
  OFFLINE_AFTER_MS,
  RECONNECTING_AFTER_MS,
  RELOAD_AFTER_HIDDEN_MS,
  rememberHost,
} from "../lib/connection.ts";
import { isCompact } from "../lib/layout.ts";
import {
  connectionStateAtom,
  deviceSessionAtom,
  retryConnection,
  type ConnectionState,
} from "../rpc/client.ts";
import { connectionNoticeAtom, connectionRetryAtom } from "../state/connection.ts";
import { environmentAtom, reloadEnvironmentAtom } from "../state/environment.ts";
import { reloadMailAtom } from "../state/mail.ts";
import { useCompact } from "./useLayout.ts";

const readOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;

const useOnline = () => {
  const [online, setOnline] = useState(readOnline);
  useEffect(() => {
    const update = () => setOnline(readOnline());
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
};

export const useHostName = () => {
  const environment = useAtomValue(environmentAtom);
  const session = useAtomValue(deviceSessionAtom);
  return environment?.description.name ?? session?.environment.name ?? "Kinglet";
};

export const useChangesBlocked = () => {
  const compact = useCompact();
  const notice = useAtomValue(connectionNoticeAtom);
  return compact && notice._tag !== "none";
};

export const useRetryConnection = () => {
  const bump = useAtomSet(connectionRetryAtom);
  return () => {
    bump((count) => count + 1);
    retryConnection();
  };
};

function useConnectionNotice(connection: ConnectionState) {
  const online = useOnline();
  const retries = useAtomValue(connectionRetryAtom);
  const setNotice = useAtomSet(connectionNoticeAtom);
  const downSince = useRef<number | null>(null);
  const lastContact = useRef<number | null>(null);
  const retried = useRef(retries);

  useEffect(() => {
    const now = Date.now();
    if (connection === "connected") {
      lastContact.current = now;
      downSince.current = null;
    } else if (connection === "signedOut") {
      downSince.current = null;
    } else if (downSince.current === null) {
      downSince.current = now;
      if (lastContact.current !== null) lastContact.current = now;
    }
    if (retried.current !== retries && downSince.current !== null)
      downSince.current = now - RECONNECTING_AFTER_MS;
    retried.current = retries;
    const since = downSince.current;
    const publish = () =>
      setNotice(
        noticeFor({
          online,
          downFor: since === null ? null : Date.now() - since,
          lastContact: connection === "connected" ? Date.now() : lastContact.current,
        }),
      );
    publish();
    if (since === null) return;
    const timers = [RECONNECTING_AFTER_MS, OFFLINE_AFTER_MS]
      .map((threshold) => threshold - (now - since))
      .filter((wait) => wait > 0)
      .map((wait) => setTimeout(publish, wait));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [connection, online, retries, setNotice]);
}

function useReloadAfterBackground(connection: ConnectionState) {
  const reloadMail = useAtomSet(reloadMailAtom);
  const reloadEnvironment = useAtomSet(reloadEnvironmentAtom);
  const connected = useRef(connection === "connected");

  useEffect(() => {
    connected.current = connection === "connected";
  }, [connection]);

  useEffect(() => {
    let hiddenAt = document.visibilityState === "hidden" ? Date.now() : null;
    const change = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt === null) return;
      const away = Date.now() - hiddenAt;
      hiddenAt = null;
      if (away <= RELOAD_AFTER_HIDDEN_MS || !connected.current || !isCompact()) return;
      reloadMail();
      reloadEnvironment();
    };
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, [reloadMail, reloadEnvironment]);
}

function useLastHost(connection: ConnectionState) {
  const session = useAtomValue(deviceSessionAtom);
  const environment = useAtomValue(environmentAtom);
  const lastWrite = useRef<number | null>(null);
  const linked = session !== null;
  const hostName = environment?.description.name ?? session?.environment.name ?? "";
  const environmentId = environment?.description.id ?? session?.environment.id ?? "";

  useEffect(() => {
    if (!linked) return;
    if (connection === "signedOut") {
      lastWrite.current = null;
      forgetHost();
      return;
    }
    if (connection !== "connected") return;
    const write = () => {
      const now = Date.now();
      if (lastWrite.current !== null && now - lastWrite.current < LAST_HOST_EVERY_MS) return;
      lastWrite.current = now;
      rememberHost({ hostName, environmentId, lastContact: new Date(now).toISOString() });
    };
    write();
    const timer = setInterval(write, LAST_HOST_EVERY_MS);
    return () => clearInterval(timer);
  }, [linked, connection, hostName, environmentId]);
}

export function useConnectionWatch() {
  const connection = useAtomValue(connectionStateAtom);
  useConnectionNotice(connection);
  useReloadAfterBackground(connection);
  useLastHost(connection);
}
