import { useAtom, useAtomSet } from "@effect/atom-react";
import { noticeAtom } from "../state/mail.ts";
import {
  notificationsEnabledAtom,
  notificationsOffered,
  notificationsSupported,
  storeNotificationsEnabled,
} from "../state/notifications.ts";

export const BLOCKED_TEXT =
  "Notifications are blocked. Allow them for Kinglet in your browser settings.";

export const UNDECIDED_TEXT =
  "Kinglet needs your permission to show notifications. Turn them on again to answer the prompt.";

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
    setNotice({ id: Date.now(), text: permission === "denied" ? BLOCKED_TEXT : UNDECIDED_TEXT });
  };

  return {
    offered: notificationsOffered,
    supported: notificationsSupported,
    enabled,
    blocked: notificationsSupported && Notification.permission === "denied",
    setOn,
    toggle: () => setOn(!enabled),
  };
}
