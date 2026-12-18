import { Check, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import {
  setAppearance,
  THEME_MODES,
  useAppearance,
  useResolvedDark,
  type Appearance,
  type ThemeMode,
} from "../../lib/appearance.ts";
import {
  themeGroupLabels,
  themes,
  type Palette,
  type ThemeEntry,
  type ThemeGroup,
  type ThemeId,
} from "../../lib/themes.ts";

const modeText: Record<ThemeMode, { readonly label: string; readonly icon: LucideIcon }> = {
  system: { label: "System", icon: Monitor },
  light: { label: "Light", icon: Sun },
  dark: { label: "Dark", icon: Moon },
};

const groups = Object.keys(themeGroupLabels) as ReadonlyArray<ThemeGroup>;

export function ThemePreview(props: { readonly palette: Palette }) {
  const { palette } = props;
  return (
    <div
      aria-hidden="true"
      className="flex h-16 overflow-hidden rounded-md border"
      style={{ background: palette.background, borderColor: palette.border }}
    >
      <div
        className="flex w-1/3 flex-col gap-1 border-r p-1.5"
        style={{ background: palette.surface, borderColor: palette.border }}
      >
        <span className="h-1.5 w-full rounded-sm" style={{ background: palette.accentSoft }} />
        <span className="h-1.5 w-3/4 rounded-sm" style={{ background: palette.muted }} />
        <span className="h-1.5 w-2/3 rounded-sm" style={{ background: palette.muted }} />
      </div>
      <div className="flex flex-1 flex-col gap-1 p-1.5">
        <span className="h-1.5 w-2/3 rounded-sm" style={{ background: palette.foreground }} />
        <span className="h-1.5 w-full rounded-sm" style={{ background: palette.muted }} />
        <div
          className="mt-auto flex items-center justify-end gap-1 rounded-sm p-1"
          style={{ background: palette.surfaceRaised }}
        >
          <span
            className="flex h-2.5 w-6 items-center justify-center rounded-sm"
            style={{ background: palette.accent }}
          >
            <span
              className="h-0.5 w-3 rounded-full"
              style={{ background: palette.accentForeground }}
            />
          </span>
        </div>
      </div>
    </div>
  );
}

function ThemeOption(props: {
  readonly theme: ThemeEntry;
  readonly dark: boolean;
  readonly selected: boolean;
  readonly onSelect: (theme: ThemeId) => void;
}) {
  const { theme } = props;
  return (
    <label
      className={`relative flex cursor-pointer flex-col gap-2 rounded-lg border bg-surface-raised p-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
        props.selected ? "border-accent ring-1 ring-accent" : "border-border hover:border-muted"
      }`}
    >
      <input
        type="radio"
        name="appearance-theme"
        value={theme.id}
        className="sr-only"
        checked={props.selected}
        onChange={() => props.onSelect(theme.id)}
      />
      <ThemePreview palette={props.dark ? theme.dark : theme.light} />
      <span className="flex items-start justify-between gap-2 px-0.5">
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{theme.label}</span>
          <span className="truncate text-xs text-muted">{theme.origin}</span>
        </span>
        {props.selected ? (
          <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
            <Check className="size-3" strokeWidth={3} />
          </span>
        ) : null}
      </span>
    </label>
  );
}

export function AppearanceForm(props: {
  readonly appearance: Appearance;
  readonly dark: boolean;
  readonly onChange: (patch: Partial<Appearance>) => void;
}) {
  const { appearance } = props;
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2" aria-labelledby="appearance-mode">
        <h3 id="appearance-mode" className="text-sm font-semibold">
          Mode
        </h3>
        <div
          role="radiogroup"
          aria-labelledby="appearance-mode"
          className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-surface p-1"
        >
          {THEME_MODES.map((mode) => {
            const { label, icon: Icon } = modeText[mode];
            const active = appearance.mode === mode;
            return (
              <label
                key={mode}
                className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
                  active
                    ? "bg-surface-raised font-medium shadow-sm"
                    : "text-muted hover:text-foreground"
                }`}
              >
                <input
                  type="radio"
                  name="appearance-mode"
                  value={mode}
                  className="sr-only"
                  checked={active}
                  onChange={() => props.onChange({ mode })}
                />
                <Icon className="size-4" />
                {label}
              </label>
            );
          })}
        </div>
        <p className="text-xs text-muted">
          System follows your computer's light or dark setting. Stored per device.
        </p>
      </section>

      {groups.map((group) => (
        <section
          key={group}
          className="flex flex-col gap-2"
          aria-labelledby={`appearance-${group}`}
        >
          <h3 id={`appearance-${group}`} className="text-sm font-semibold">
            {themeGroupLabels[group]}
          </h3>
          <div
            role="radiogroup"
            aria-labelledby={`appearance-${group}`}
            className="grid grid-cols-2 gap-3 sm:grid-cols-3"
          >
            {themes
              .filter((theme) => theme.group === group)
              .map((theme) => (
                <ThemeOption
                  key={theme.id}
                  theme={theme}
                  dark={props.dark}
                  selected={appearance.theme === theme.id}
                  onSelect={(id) => props.onChange({ theme: id })}
                />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function AppearanceSection() {
  const appearance = useAppearance();
  const dark = useResolvedDark();
  return <AppearanceForm appearance={appearance} dark={dark} onChange={setAppearance} />;
}
