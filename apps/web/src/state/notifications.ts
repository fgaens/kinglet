import type { AppNotification } from "@kinglet/contracts";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { currentPlatform, isAppleTouch } from "../lib/homeScreen.ts";
import { KingletClient } from "../rpc/client.ts";
import { subscribe } from "../rpc/subscribe.ts";

export const STORAGE_KEY = "kinglet.notifications";

export const notificationsOffered =
  typeof window !== "undefined" && !isAppleTouch(currentPlatform());

export const notificationsSupported = notificationsOffered && "Notification" in window;

const readStored = () => {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

export const storedEnabled = () =>
  notificationsSupported && readStored() === "on" && Notification.permission === "granted";

export const notificationsEnabledAtom = Atom.make(storedEnabled()).pipe(Atom.keepAlive);

export const storeNotificationsEnabled = (enabled: boolean) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    return;
  }
};

type Listener = (notification: AppNotification) => void;

const listeners = new Set<Listener>();

export const onAppNotification = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const emitAppNotification = (notification: AppNotification) => {
  for (const listener of listeners) listener(notification);
};

export const notificationEventsAtom = KingletClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* KingletClient;
      yield* subscribe(
        client("notifications.events", undefined),
        (notification) => Effect.sync(() => emitAppNotification(notification)),
        () => [],
      );
    }),
  )
  .pipe(Atom.keepAlive);
