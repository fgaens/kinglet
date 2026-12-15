import * as Schema from "effect/Schema";

export const ACCOUNT_COLORS = [
  "fuchsia",
  "sky",
  "emerald",
  "amber",
  "rose",
  "violet",
  "teal",
  "slate",
] as const;

export const AccountColor = Schema.Literals(ACCOUNT_COLORS);
export type AccountColor = typeof AccountColor.Type;
