import { useAtomValue } from "@effect/atom-react";
import { useState, type ReactNode } from "react";
import { useCompactScreens, type Pane, type Screen } from "../../hooks/useCompactScreens.ts";
import { useCompact } from "../../hooks/useLayout.ts";
import { usePaneWidths } from "../../hooks/usePaneWidths.ts";
import { MIN_READER_WIDTH, paneLimits } from "../../lib/paneWidths.ts";
import { connectionNoticeAtom } from "../../state/connection.ts";
import { ConnectionBanner } from "./ConnectionBanner.tsx";
import { EnvironmentStatus } from "./EnvironmentStatus.tsx";
import { NotificationToggle } from "./NotificationToggle.tsx";
import { PaneResizer } from "./PaneResizer.tsx";
import { BackButton } from "./CompactNav.tsx";
import { SettingsButton } from "./SettingsButton.tsx";

export type { Pane };

const paneVisibility = (pane: Pane, active: Pane) => (pane === active ? "flex" : "hidden md:flex");

interface ShellProps {
  readonly sidebar: (navigate: (pane: Pane) => void) => ReactNode;
  readonly list: (navigate: (pane: Pane) => void) => ReactNode;
  readonly reader: (navigate: (pane: Pane) => void) => ReactNode;
  readonly assistant: (navigate: (pane: Pane) => void) => ReactNode;
  readonly assistantOpen: boolean;
  readonly wideList?: boolean;
}

function CompactShell(
  props: ShellProps & { readonly screen: Screen; readonly navigate: (pane: Pane) => void },
) {
  const { screen, navigate } = props;
  const covered = screen !== "list";
  const top = useAtomValue(connectionNoticeAtom)._tag === "none" ? "pt-safe" : "";
  return (
    <div
      data-layout="compact"
      className="flex h-full flex-col overflow-hidden bg-background text-foreground"
    >
      <ConnectionBanner />
      <div className="relative min-h-0 flex-1">
        <section
          data-pane="list"
          inert={covered}
          className={`absolute inset-0 flex flex-col bg-background ${top} px-safe pb-safe ${
            covered ? "invisible" : ""
          }`}
        >
          {props.list(navigate)}
        </section>
        {screen === "mailboxes" ? (
          <aside
            data-pane="sidebar"
            className={`absolute inset-0 flex flex-col bg-surface ${top} px-safe pb-safe`}
          >
            <header className="flex h-12 shrink-0 items-center gap-2 px-4">
              <BackButton label="Back" onClick={() => navigate("list")} />
              <h1 className="min-w-0 flex-1 truncate font-semibold tracking-tight">Mailboxes</h1>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {props.sidebar(navigate)}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-1.5">
              <EnvironmentStatus />
              <div className="-mr-2 flex shrink-0 items-center gap-0.5">
                <SettingsButton />
                <NotificationToggle />
              </div>
            </div>
          </aside>
        ) : null}
        {screen === "message" ? (
          <main
            data-pane="reader"
            className={`absolute inset-0 flex flex-col bg-background ${top} px-safe`}
          >
            {props.reader(navigate)}
          </main>
        ) : null}
        {screen === "assistant" ? (
          <aside
            data-pane="assistant"
            className={`absolute inset-0 flex flex-col bg-background ${top} px-safe pb-safe`}
          >
            {props.assistant(navigate)}
          </aside>
        ) : null}
      </div>
    </div>
  );
}

export function AppShell(props: ShellProps) {
  const wide = props.wideList === true;
  const [active, setActive] = useState<Pane>("list");
  const panes = usePaneWidths();
  const compact = useCompact();
  const screens = useCompactScreens(compact, props.assistantOpen);
  if (compact)
    return <CompactShell {...props} screen={screens.screen} navigate={screens.navigate} />;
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
    <div
      ref={panes.shellRef}
      style={panes.style}
      className="flex h-full overflow-hidden bg-background text-foreground"
    >
      <aside
        data-pane="sidebar"
        style={{ minWidth: paneLimits.sidebar.min }}
        className={`${paneVisibility("sidebar", active)} relative w-full flex-col border-border bg-surface md:w-(--sidebar-width) md:border-r`}
      >
        <PaneResizer
          pane="sidebar"
          label="Resize sidebar"
          edge="right"
          panes={panes}
          className="md:block"
        />
        <div className="flex h-12 items-center gap-2 px-4">
          <img src="/icon.svg" alt="" className="size-6" />
          <span className="font-semibold tracking-tight">Kinglet</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{props.sidebar(setActive)}</div>
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-1.5">
          <EnvironmentStatus />
          <div className="-mr-2 flex shrink-0 items-center gap-0.5">
            <SettingsButton />
            <NotificationToggle />
          </div>
        </div>
      </aside>
      <section
        data-pane="list"
        style={{ minWidth: paneLimits.list.min }}
        className={`${paneVisibility(wide && active === "reader" ? "reader" : "list", active)} relative w-full flex-col border-border ${
          wide ? "md:flex-1" : "md:w-(--list-width) md:border-r"
        }`}
      >
        {wide ? null : (
          <PaneResizer
            pane="list"
            label="Resize message list"
            edge="right"
            panes={panes}
            className="md:block"
          />
        )}
        {props.list(setActive)}
      </section>
      {wide ? null : (
        <main
          data-pane="reader"
          style={{ minWidth: MIN_READER_WIDTH }}
          className={`${readerVisibility} flex-1 flex-col`}
        >
          {props.reader(setActive)}
        </main>
      )}
      <aside
        data-pane="assistant"
        style={{ minWidth: paneLimits.assistant.min }}
        className={`${assistantVisibility} relative w-full flex-col border-border md:flex-1 md:border-l xl:w-(--assistant-width) xl:flex-initial`}
      >
        <PaneResizer
          pane="assistant"
          label="Resize assistant"
          edge="left"
          panes={panes}
          className="xl:block"
        />
        {props.assistant(setActive)}
      </aside>
    </div>
  );
}
