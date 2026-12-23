import { Menu } from "@base-ui/react/menu";
import { Ellipsis, type LucideIcon } from "lucide-react";

export default function MoreActions({
  commands,
  blocked,
  disabled,
}: {
  readonly commands: ReadonlyArray<{
    readonly worksOffline?: boolean;
    readonly label: string;
    readonly key: string;
    readonly icon: LucideIcon;
    readonly run: () => unknown;
  }>;
  readonly blocked: boolean;
  readonly disabled: boolean;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="More message actions"
        title="More message actions"
        className="inline-flex size-8 compact:size-11 items-center justify-center rounded-md text-muted hover:bg-surface data-popup-open:bg-surface"
      >
        <Ellipsis className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={4} className="z-30">
          <Menu.Popup className="max-h-(--available-height) w-60 max-w-(--available-width) overflow-y-auto rounded-lg border border-border bg-surface-raised p-1 shadow-lg">
            {commands.map(({ label, key, icon: Icon, run, worksOffline }) => (
              <Menu.Item
                key={label}
                disabled={disabled || (blocked && !worksOffline)}
                onClick={() => void run()}
                className="flex cursor-pointer compact:min-h-11 items-center gap-2 rounded-md px-2 py-2 text-sm outline-none data-disabled:opacity-50 data-highlighted:bg-accent-soft"
              >
                <Icon className={key === "#" ? "size-4 text-danger" : "size-4 text-muted"} />
                {label}
                <kbd className="ml-auto text-xs text-muted">{key}</kbd>
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
