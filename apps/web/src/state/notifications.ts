import type { AppNotification } from "@kinglet/contracts";
import { Effect, Stream } from "effect";
import { Atom } from "effect/reactivity";
import { KingletClient } from "../rpc/client.ts";

export const STORAGE_KEY = "kinglet.notifications";

export const notificationsSupported = typeof window !== "undefined" && "Notification" in window;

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

export const notificationEventsAtom = KingletClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* KingletClient;
      yield* client("notifications.events", undefined).pipe(
        Stream.runForEach((notification) =>
          Effect.sync(() => {
            for (const listener of listeners) listener(notification);
          }),
        ),
        Effect.retry({ times: Number.POSITIVE_INFINITY }),
      );
    }),
  )
  .pipe(Atom.keepAlive);
