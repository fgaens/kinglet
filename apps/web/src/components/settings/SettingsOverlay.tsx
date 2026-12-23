import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import {
  Bell,
  Info,
  KeyRound,
  Palette,
  Server,
  Workflow,
  Sparkles,
  UserCheck,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCompact } from "../../hooks/useLayout.ts";
import { useEffect, useEffectEvent, useState, type ComponentType } from "react";
import {
  closeSettings,
  openSettings,
  settingsGroups,
  parseSettingsHash,
  type SettingsSection,
} from "../../lib/settingsRoute.ts";
import { Select } from "../ui/Field.tsx";
import { AboutSection } from "./AboutSection.tsx";
import { AccountsSection } from "./AccountsSection.tsx";
import { AgentAccessSection } from "./AgentAccessSection.tsx";
import { AppearanceSection } from "./AppearanceSection.tsx";
import { AssistantSection, AutomationSection } from "./AssistantSection.tsx";
import { DestinationsSection } from "./DestinationsSection.tsx";
import { EnvironmentsSection } from "./EnvironmentsSection.tsx";
import { NotificationsSection } from "./NotificationsSection.tsx";
import { usePendingEdits } from "./PendingEdits.tsx";

export type SectionEntry = {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly component: ComponentType;
};

export const sectionEntries: Record<SettingsSection, SectionEntry> = {
  notifications: { label: "Notifications", icon: Bell, component: NotificationsSection },
  appearance: { label: "Appearance", icon: Palette, component: AppearanceSection },
  assistant: { label: "Assistant", icon: Sparkles, component: AssistantSection },
  automation: { label: "Automation", icon: Workflow, component: AutomationSection },
  senders: { label: "Senders", icon: UserCheck, component: DestinationsSection },
  accounts: { label: "Accounts", icon: Users, component: AccountsSection },
  access: { label: "External agents", icon: KeyRound, component: AgentAccessSection },
  environments: { label: "Environments", icon: Server, component: EnvironmentsSection },
  about: { label: "About", icon: Info, component: AboutSection },
};

export function SettingsPanel(props: {
  readonly section: SettingsSection | null;
  readonly sections: Record<SettingsSection, SectionEntry>;
  readonly onSelect: (section: SettingsSection) => void;
  readonly onClose: () => void;
}) {
  const shown = props.section ?? undefined;
  const entry = shown === undefined ? undefined : props.sections[shown];
  const Content = entry?.component;
  const compact = useCompact();
  const Assistant = props.sections.assistant.component;
  const [assistantVisited, setAssistantVisited] = useState(false);
  if (shown === "assistant" && !assistantVisited) setAssistantVisited(true);
  if (shown === undefined && assistantVisited) setAssistantVisited(false);
  return (
    <BaseDialog.Root
      open={props.section !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-black/40" />
        <BaseDialog.Popup
          className={`fixed inset-0 z-50 flex flex-col overflow-hidden bg-background shadow-2xl outline-none md:flex-row lg:inset-6 lg:rounded-xl lg:border lg:border-border${
            compact ? " pt-safe px-safe pb-safe" : ""
          }`}
        >
          <nav
            aria-label="Settings sections"
            className="flex min-h-0 shrink-0 flex-col border-border bg-surface md:w-56 md:border-r"
          >
            <div className="flex h-12 items-center justify-between px-4">
              <BaseDialog.Title className="font-semibold tracking-tight">Settings</BaseDialog.Title>
              <BaseDialog.Close
                aria-label="Close settings"
                className="rounded-md p-1 text-muted hover:bg-surface-raised hover:text-foreground md:hidden"
              >
                <X className="size-4" />
              </BaseDialog.Close>
            </div>
            <div className="px-4 pb-3 md:hidden">
              <Select
                className="w-full"
                aria-label="Settings section"
                value={shown}
                onChange={(event) => props.onSelect(event.target.value as SettingsSection)}
              >
                {settingsGroups.flatMap((group) =>
                  group.sections.map((id) => (
                    <option key={id} value={id}>
                      {props.sections[id].label}
                    </option>
                  )),
                )}
              </Select>
            </div>
            <div className="hidden gap-1 px-2 pb-2 md:flex md:flex-col md:gap-4 md:overflow-y-auto">
              {settingsGroups.map((group, index) => (
                <div key={group.heading} className="flex gap-1 md:flex-col">
                  <h3
                    id={`settings-nav-group-${index}`}
                    className={`px-2 text-xs font-medium text-muted ${
                      group.headingHidden === true ? "sr-only" : "max-md:sr-only"
                    }`}
                  >
                    {group.heading}
                  </h3>
                  <ul
                    role="group"
                    aria-labelledby={`settings-nav-group-${index}`}
                    className="flex gap-1 md:flex-col"
                  >
                    {group.sections.map((id) => {
                      const item = props.sections[id];
                      const Icon = item.icon;
                      const active = id === shown;
                      return (
                        <li key={id}>
                          <button
                            type="button"
                            aria-current={active ? "page" : undefined}
                            onClick={() => props.onSelect(id)}
                            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm whitespace-nowrap ${
                              active ? "bg-accent-soft font-medium" : "hover:bg-surface-raised"
                            }`}
                          >
                            <Icon className="size-4 shrink-0 text-muted" />
                            {item.label}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </nav>
          <section className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="hidden md:flex h-12 shrink-0 items-center justify-between border-b border-border px-4 md:px-6">
              <h2 className="text-sm font-semibold">{entry?.label}</h2>
              <BaseDialog.Close
                aria-label="Close settings"
                className="hidden rounded-md p-1 text-muted hover:bg-surface hover:text-foreground md:inline-flex"
              >
                <X className="size-4" />
              </BaseDialog.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-6">
              <div className="mx-auto max-w-2xl">
                {assistantVisited ? (
                  <div hidden={shown !== "assistant"}>
                    <Assistant />
                  </div>
                ) : null}
                {Content === undefined || shown === "assistant" ? null : <Content key={shown} />}
              </div>
            </div>
          </section>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export function SettingsOverlay() {
  const [section, setSection] = useState(() => parseSettingsHash(window.location.hash));
  const { requestClose, wrap, edits } = usePendingEdits();
  const close = () => {
    setSection(null);
    closeSettings();
  };
  const followRoute = useEffectEvent(() => {
    const next = parseSettingsHash(window.location.hash);
    if (next === section) return;
    if (
      section !== null &&
      edits.size &&
      (next === null || [...edits.values()].some((edit) => edit.modal))
    ) {
      openSettings(section);
      requestClose(() => {
        if (next === null) close();
        else openSettings(next);
      });
      return;
    }
    setSection(next);
  });
  useEffect(() => {
    const changed = () => followRoute();
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return wrap(
    <SettingsPanel
      section={section}
      sections={sectionEntries}
      onSelect={openSettings}
      onClose={() => requestClose(close)}
    />,
  );
}
