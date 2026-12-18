import { useAtomValue } from "@effect/atom-react";
import { useEffect, useEffectEvent } from "react";
import { openSettings } from "../lib/settingsRoute.ts";
import { composeAtom } from "../state/mail.ts";
import type { MessageActions } from "./useMessageActions.ts";
import type { SearchControls } from "./useSearch.ts";

export interface ScreenerShortcuts {
  readonly next: () => void;
  readonly previous: () => void;
  readonly allow: () => void;
  readonly deny: () => void;
}

const OVERLAY_SELECTOR = '[role="dialog"], [role="menu"], [role="listbox"]';
const REPEATABLE_KEYS = new Set(["j", "k"]);

export const isTypingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest(OVERLAY_SELECTOR) !== null) return true;
  return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
};

export const shortcutFor = (
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "target"> & {
    readonly repeat?: boolean;
  },
  actions: MessageActions,
  screener: ScreenerShortcuts | null = null,
  search: Pick<SearchControls, "active" | "open" | "close"> | null = null,
): (() => void) | null => {
  if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return null;
  if (event.repeat === true && !REPEATABLE_KEYS.has(event.key)) return null;
  if (search !== null) {
    if (event.key === "/") return search.open;
    if (event.key === "Escape" && search.active) return search.close;
  }
  if (screener !== null) {
    switch (event.key) {
      case "j":
        return screener.next;
      case "k":
        return screener.previous;
      case "y":
        return screener.allow;
      case "n":
        return screener.deny;
    }
  }
  switch (event.key) {
    case "j":
      return actions.next;
    case "k":
      return actions.previous;
    case "e":
      return actions.archive;
    case "#":
      return actions.trash;
    case "s":
      return actions.toggleFlag;
    case "u":
      return actions.toggleRead;
    case "b":
      return actions.openSnooze;
    case "d":
      return actions.openMoveSender;
    case "m":
      return actions.toggleMute;
    case "l":
      return actions.toggleReplyLater;
    case "r":
      return () => actions.reply("reply");
    case "a":
      return () => actions.reply("replyAll");
    case "f":
      return () => actions.reply("forward");
    case "c":
      return actions.compose;
    case ".":
      return actions.ask;
    case "v":
      return actions.toggleReadAloud;
    case ",":
      return () => openSettings();
    default:
      return null;
  }
};

export function useMailShortcuts(
  actions: MessageActions,
  screener: ScreenerShortcuts | null,
  search: SearchControls | null = null,
) {
  const composing = useAtomValue(composeAtom) !== null;
  const handle = useEffectEvent((event: KeyboardEvent) => {
    const run = shortcutFor(event, actions, screener, search);
    if (run === null) return;
    event.preventDefault();
    run();
  });

  useEffect(() => {
    if (composing) return;
    const onKeyDown = (event: KeyboardEvent) => handle(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [composing]);
}
