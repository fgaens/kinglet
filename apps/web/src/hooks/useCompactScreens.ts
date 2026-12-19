import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { MessageId } from "@kinglet/contracts";
import { useContext, useEffect, useRef } from "react";
import {
  ASSISTANT_HASH,
  currentRoute,
  goBack,
  MAILBOXES_HASH,
  messageHash,
  parseRoute,
  pushHash,
  replaceHash,
  useHash,
} from "../lib/history.ts";
import { selectedMessageIdAtom } from "../state/mail.ts";

export type Pane = "sidebar" | "list" | "reader" | "assistant";
export type Screen = "list" | "mailboxes" | "message" | "assistant";

export const compactNavigate = (pane: Pane, selected: () => MessageId | null) => {
  const route = currentRoute();
  switch (pane) {
    case "sidebar":
      if (route._tag !== "mailboxes") pushHash(MAILBOXES_HASH);
      return;
    case "assistant":
      if (route._tag !== "assistant") pushHash(ASSISTANT_HASH);
      return;
    case "reader": {
      const id = selected();
      if (id === null) return;
      const hash = messageHash(id);
      if (route._tag === "message") {
        if (route.messageId !== id) replaceHash(hash);
      } else pushHash(hash);
      return;
    }
    case "list":
      if (route._tag !== "list") goBack();
      return;
  }
};

export function useCompactScreens(compact: boolean, assistantOpen: boolean) {
  const registry = useContext(RegistryContext);
  const route = parseRoute(useHash());
  const selected = useAtomValue(selectedMessageIdAtom);
  const setSelected = useAtomSet(selectedMessageIdAtom);
  const routeMessage = route._tag === "message" ? route.messageId : null;
  const wasCompact = useRef(compact);
  const previousRoute = useRef(routeMessage);
  const previousSelected = useRef(selected);

  useEffect(() => {
    const entered = compact && !wasCompact.current;
    wasCompact.current = compact;
    if (!entered) return;
    const shown = registry.get(selectedMessageIdAtom);
    if (shown !== null && currentRoute()._tag !== "settings") replaceHash(messageHash(shown));
  }, [compact, registry]);

  useEffect(() => {
    const before = previousRoute.current;
    previousRoute.current = routeMessage;
    if (!compact || before === routeMessage) return;
    if (registry.get(selectedMessageIdAtom) !== routeMessage) setSelected(routeMessage);
  }, [compact, routeMessage, registry, setSelected]);

  useEffect(() => {
    const before = previousSelected.current;
    previousSelected.current = selected;
    if (!compact || before === selected) return;
    const now = currentRoute();
    if (now._tag !== "message") return;
    if (selected === null) goBack();
    else if (now.messageId !== selected) replaceHash(messageHash(selected));
  }, [compact, selected]);

  const screen: Screen =
    route._tag === "mailboxes"
      ? "mailboxes"
      : route._tag === "message"
        ? "message"
        : route._tag === "assistant" && assistantOpen
          ? "assistant"
          : "list";

  const navigate = (pane: Pane) => compactNavigate(pane, () => registry.get(selectedMessageIdAtom));

  return { screen, navigate };
}
