import type { SenderDestination, SenderNotify } from "@kinglet/contracts";
import { Inbox, Newspaper, Receipt, type LucideIcon } from "lucide-react";
export const destinationIcons: Record<SenderDestination, LucideIcon> = {
  imbox: Inbox,
  feed: Newspaper,
  paperTrail: Receipt,
};

export const notifyOptionHints: Record<SenderNotify, string> = {
  default: "Follow your notification settings",
  always: "Even from The Feed or Paper Trail",
  never: "Unless you watch the conversation",
};
