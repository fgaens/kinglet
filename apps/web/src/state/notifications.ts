import type { AppNotification } from "@nai/contracts";
import { Effect, Stream } from "effect";
import { Atom } from "effect/reactivity";
import { NaiClient } from "../rpc/client.ts";

const STORAGE_KEY = "nai.notifications";

export const notificationsSupported = typeof window !== "undefined" && "Notification" in window;

const storedEnabled = () =>
  notificationsSupported &&
  window.localStorage.getItem(STORAGE_KEY) === "on" &&
  Notification.permission === "granted";

export const notificationsEnabledAtom = Atom.make(storedEnabled()).pipe(Atom.keepAlive);

export const storeNotificationsEnabled = (enabled: boolean) =>
  window.localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");

type Listener = (notification: AppNotification) => void;

const listeners = new Set<Listener>();

export const onAppNotification = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const notificationEventsAtom = NaiClient.runtime
  .atom(
    Effect.gen(function* () {
      const client = yield* NaiClient;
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
