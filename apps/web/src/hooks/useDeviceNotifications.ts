import { useAtom, useAtomSet } from "@effect/atom-react";
import { noticeAtom } from "../state/mail.ts";
import {
  notificationsEnabledAtom,
  notificationsSupported,
  storeNotificationsEnabled,
} from "../state/notifications.ts";

export const BLOCKED_TEXT =
  "Notifications are blocked. Allow them for Kinglet in your browser settings.";

export function useDeviceNotifications() {
  const [enabled, setEnabled] = useAtom(notificationsEnabledAtom);
  const setNotice = useAtomSet(noticeAtom);

  const apply = (next: boolean) => {
    storeNotificationsEnabled(next);
    setEnabled(next);
  };

  const setOn = async (next: boolean) => {
    if (!notificationsSupported) return;
    if (!next) return apply(false);
    const permission =
      Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    if (permission === "granted") return apply(true);
    setNotice({ id: Date.now(), text: BLOCKED_TEXT });
  };

  return {
    supported: notificationsSupported,
    enabled,
    blocked: notificationsSupported && Notification.permission === "denied",
    setOn,
    toggle: () => setOn(!enabled),
  };
}
