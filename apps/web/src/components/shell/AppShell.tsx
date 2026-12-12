import { useState, type ReactNode } from "react";
import { ConnectionIndicator } from "./ConnectionIndicator.tsx";

export type Pane = "sidebar" | "list" | "reader";

const paneVisibility = (pane: Pane, active: Pane) => (pane === active ? "flex" : "hidden md:flex");

export function AppShell(props: {
  readonly sidebar: (navigate: (pane: Pane) => void) => ReactNode;
  readonly list: (navigate: (pane: Pane) => void) => ReactNode;
  readonly reader: (navigate: (pane: Pane) => void) => ReactNode;
}) {
  const [active, setActive] = useState<Pane>("list");
  return (
    <div className="flex h-full overflow-hidden bg-background text-foreground">
      <aside
        className={`${paneVisibility("sidebar", active)} w-full flex-col border-border bg-surface md:w-60 md:shrink-0 md:border-r`}
      >
        <div className="flex h-12 items-center gap-2 px-4">
          <img src="/icon.svg" alt="" className="size-6" />
          <span className="font-semibold tracking-tight">nai</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{props.sidebar(setActive)}</div>
        <div className="border-t border-border px-4 py-2">
          <ConnectionIndicator />
        </div>
      </aside>
      <section
        className={`${paneVisibility("list", active)} w-full min-w-0 flex-col border-border md:w-96 md:shrink-0 md:border-r`}
      >
        {props.list(setActive)}
      </section>
      <main className={`${paneVisibility("reader", active)} min-w-0 flex-1 flex-col`}>
        {props.reader(setActive)}
      </main>
    </div>
  );
}
