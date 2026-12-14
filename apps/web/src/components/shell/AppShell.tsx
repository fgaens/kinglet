import { useState, type ReactNode } from "react";
import { ConnectionIndicator } from "./ConnectionIndicator.tsx";
import { NotificationToggle } from "./NotificationToggle.tsx";
import { SettingsButton } from "./SettingsButton.tsx";

export type Pane = "sidebar" | "list" | "reader" | "assistant";

const paneVisibility = (pane: Pane, active: Pane) => (pane === active ? "flex" : "hidden md:flex");

export function AppShell(props: {
  readonly sidebar: (navigate: (pane: Pane) => void) => ReactNode;
  readonly list: (navigate: (pane: Pane) => void) => ReactNode;
  readonly reader: (navigate: (pane: Pane) => void) => ReactNode;
  readonly assistant: (navigate: (pane: Pane) => void) => ReactNode;
  readonly assistantOpen: boolean;
  readonly wideList?: boolean;
}) {
  const wide = props.wideList === true;
  const [active, setActive] = useState<Pane>("list");
  const readerVisibility = props.assistantOpen
    ? active === "reader"
      ? "flex md:hidden xl:flex"
      : "hidden xl:flex"
    : paneVisibility("reader", active);
  const assistantVisibility = props.assistantOpen
    ? active === "assistant"
      ? "flex"
      : "hidden md:flex"
    : "hidden";
  return (
    <div className="flex h-full overflow-hidden bg-background text-foreground">
      <aside
        className={`${paneVisibility("sidebar", active)} w-full flex-col border-border bg-surface md:w-60 md:shrink-0 md:border-r`}
      >
        <div className="flex h-12 items-center gap-2 px-4">
          <img src="/icon.svg" alt="" className="size-6" />
          <span className="font-semibold tracking-tight">Kinglet</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{props.sidebar(setActive)}</div>
        <div className="flex items-center justify-between border-t border-border px-4 py-1.5">
          <ConnectionIndicator />
          <div className="-mr-2 flex items-center gap-0.5">
            <SettingsButton />
            <NotificationToggle />
          </div>
        </div>
      </aside>
      <section
        className={`${paneVisibility(wide && active === "reader" ? "reader" : "list", active)} w-full min-w-0 flex-col border-border ${
          wide ? "md:flex-1" : "md:w-96 md:shrink-0 md:border-r"
        }`}
      >
        {props.list(setActive)}
      </section>
      {wide ? null : (
        <main className={`${readerVisibility} min-w-0 flex-1 flex-col`}>
          {props.reader(setActive)}
        </main>
      )}
      <aside
        className={`${assistantVisibility} w-full min-w-0 flex-col border-border md:flex-1 md:border-l xl:w-[420px] xl:flex-none`}
      >
        {props.assistant(setActive)}
      </aside>
    </div>
  );
}
