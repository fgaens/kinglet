import { ACCOUNT_COLORS, type Account, type AccountColor } from "@kinglet/contracts";
import { accountColorClass } from "../../lib/accountColors.ts";

const ring = (selected: boolean) =>
  selected ? "ring-2 ring-foreground/70 ring-offset-2 ring-offset-surface-raised" : "";

export function AccountColorPicker(props: {
  readonly account: Pick<Account, "email" | "color">;
  readonly onSelect: (color: AccountColor | null) => void;
}) {
  const { account } = props;
  return (
    <div
      role="group"
      aria-label={`Color of ${account.email}`}
      className="flex basis-full flex-wrap items-center gap-2 pl-12"
    >
      <button
        type="button"
        aria-pressed={account.color === null}
        onClick={() => props.onSelect(null)}
        className={`rounded-full border border-border px-2 text-xs leading-5 text-muted hover:text-foreground ${ring(account.color === null)}`}
      >
        Auto
      </button>
      {ACCOUNT_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          aria-label={color}
          title={color}
          aria-pressed={account.color === color}
          onClick={() => props.onSelect(color)}
          className={`size-4 rounded-full ${accountColorClass[color]} ${ring(account.color === color)}`}
        />
      ))}
    </div>
  );
}
