import { useSyncExternalStore } from "react";
import { currentLayout, subscribeLayout, type Layout } from "../lib/layout.ts";

export const useLayout = (): Layout =>
  useSyncExternalStore(subscribeLayout, currentLayout, () => "wide");

export const useCompact = () => useLayout() === "compact";
