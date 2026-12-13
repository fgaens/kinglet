import * as Schema from "effect/Schema";
import type { SenderCategory } from "./screener.ts";

export const SenderDestination = Schema.Literals(["imbox", "feed", "paperTrail"]);
export type SenderDestination = typeof SenderDestination.Type;

export const SENDER_DESTINATIONS: ReadonlyArray<SenderDestination> = SenderDestination.literals;

export const DEFAULT_DESTINATION: SenderDestination = "imbox";

export const DESTINATION_LABELS: Record<SenderDestination, string> = {
  imbox: "Imbox",
  feed: "The Feed",
  paperTrail: "Paper Trail",
};

export const SideDestination = Schema.Literals(["feed", "paperTrail"]);
export type SideDestination = typeof SideDestination.Type;

const categoryDestinations: Record<SenderCategory, SenderDestination | null> = {
  person: "imbox",
  newsletter: "feed",
  transactional: "paperTrail",
  notification: "paperTrail",
  outreach: null,
};

export const destinationForCategory = (category: SenderCategory) => categoryDestinations[category];
