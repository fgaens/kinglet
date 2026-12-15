import { ACCOUNT_COLORS, type Account, type AccountColor } from "@kinglet/contracts";

export const accountColorClass: Readonly<Record<AccountColor, string>> = {
  fuchsia: "bg-fuchsia-600",
  sky: "bg-sky-500",
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  violet: "bg-violet-500",
  teal: "bg-teal-500",
  slate: "bg-slate-500",
};

type ColoredAccount = Pick<Account, "id" | "color">;

export const accountColors = (
  accounts: ReadonlyArray<ColoredAccount>,
): ReadonlyMap<Account["id"], AccountColor> => {
  const used = new Set(accounts.flatMap((account) => account.color ?? []));
  return new Map(
    accounts.map((account, index) => {
      if (account.color !== null) return [account.id, account.color];
      const byPosition = ACCOUNT_COLORS[index % ACCOUNT_COLORS.length] ?? ACCOUNT_COLORS[0];
      const color = used.has(byPosition)
        ? (ACCOUNT_COLORS.find((candidate) => !used.has(candidate)) ?? byPosition)
        : byPosition;
      used.add(color);
      return [account.id, color];
    }),
  );
};

export const visibleAccountColors = (accounts: ReadonlyArray<ColoredAccount>) =>
  accounts.length > 1 || accounts.some((account) => account.color !== null)
    ? accountColors(accounts)
    : new Map<Account["id"], AccountColor>();
