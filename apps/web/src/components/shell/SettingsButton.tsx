import { Settings } from "lucide-react";
import { openSettings } from "../../lib/settingsRoute.ts";
import { IconButton } from "../ui/Button.tsx";

export function SettingsButton() {
  return (
    <IconButton
      aria-label="Open settings"
      title="Settings (,)"
      className="size-7"
      onClick={() => openSettings()}
    >
      <Settings className="size-4" />
    </IconButton>
  );
}
