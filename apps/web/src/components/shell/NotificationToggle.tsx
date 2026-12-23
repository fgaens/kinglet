import { Bell, BellOff } from "lucide-react";
import { useDeviceNotifications } from "../../hooks/useDeviceNotifications.ts";
import { IconButton } from "../ui/Button.tsx";

export function NotificationToggle() {
  const device = useDeviceNotifications();
  if (!device.supported) return null;
  const label = "Desktop notifications on this device";
  return (
    <IconButton
      aria-label={label}
      title={label}
      aria-pressed={device.enabled}
      className="size-7"
      onClick={() => void device.toggle()}
    >
      {device.enabled ? <Bell className="size-4 text-accent" /> : <BellOff className="size-4" />}
    </IconButton>
  );
}
