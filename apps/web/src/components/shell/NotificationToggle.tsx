import { useAtom, useAtomSet } from "@effect/atom-react";
import { Bell, BellOff } from "lucide-react";
import { noticeAtom } from "../../state/mail.ts";
import {
  notificationsEnabledAtom,
  notificationsSupported,
  storeNotificationsEnabled,
} from "../../state/notifications.ts";
import { IconButton } from "../ui/Button.tsx";

export function NotificationToggle() {
  const [enabled, setEnabled] = useAtom(notificationsEnabledAtom);
  const setNotice = useAtomSet(noticeAtom);
  if (!notificationsSupported) return null;

  const apply = (next: boolean) => {
    storeNotificationsEnabled(next);
    setEnabled(next);
  };

  const toggle = async () => {
    if (enabled) return apply(false);
    const permission =
      Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    if (permission === "granted") return apply(true);
    setNotice({
      id: Date.now(),
      text: "Notifications are blocked. Allow them for Kinglet in your browser settings.",
    });
  };

  const label = enabled ? "Turn off notifications" : "Turn on notifications";
  return (
    <IconButton
      aria-label={label}
      title={label}
      aria-pressed={enabled}
      className="-mr-2 size-7"
      onClick={toggle}
    >
      {enabled ? <Bell className="size-4 text-accent" /> : <BellOff className="size-4" />}
    </IconButton>
  );
}
