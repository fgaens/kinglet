import type {
  NewMailPolicy,
  SenderDestination,
  SenderNotify,
  TriageCategory,
} from "@kinglet/contracts";

export interface NewMailFacts {
  readonly destination: SenderDestination;
  readonly preference: SenderNotify;
  readonly screenedOut: boolean;
  readonly muted: boolean;
  readonly watched: boolean;
}

export type NewMailVerdict = "notify" | "skip" | "triage";

export const newMailVerdict = (policy: NewMailPolicy, facts: NewMailFacts): NewMailVerdict => {
  if (facts.muted || facts.screenedOut) return "skip";
  if (facts.watched) return "notify";
  if (facts.preference === "never") return "skip";
  if (facts.preference === "always") return "notify";
  if (facts.destination !== "imbox") return "skip";
  switch (policy) {
    case "imbox":
      return "notify";
    case "selected":
      return "skip";
    case "smart":
      return "triage";
  }
};

export const ATTENTION_CATEGORIES: ReadonlyArray<TriageCategory> = ["reply", "action"];

export const smartVerdict = (category: TriageCategory | undefined): "notify" | "skip" =>
  category === undefined || ATTENTION_CATEGORIES.includes(category) ? "notify" : "skip";
