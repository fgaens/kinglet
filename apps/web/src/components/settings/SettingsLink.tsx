import type { ReactNode } from "react";
import { openSettings, settingsHash, type SettingsSection } from "../../lib/settingsRoute.ts";

export function SettingsLink(props: {
  readonly section: SettingsSection;
  readonly className: string;
  readonly children: ReactNode;
  readonly onNavigate?: () => void;
}) {
  return (
    <a
      href={settingsHash(props.section)}
      className={props.className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        props.onNavigate?.();
        openSettings(props.section);
      }}
    >
      {props.children}
    </a>
  );
}
