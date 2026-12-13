import { useAtomValue } from "@effect/atom-react";
import { useEffect, useEffectEvent } from "react";
import { openSettings } from "../lib/settingsRoute.ts";
import { composeAtom } from "../state/mail.ts";
import type { MessageActions } from "./useMessageActions.ts";

export const isTypingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest('[role="dialog"]') !== null) return true;
  return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
};

export const shortcutFor = (
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "target">,
  actions: MessageActions,
): (() => void) | null => {
  if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return null;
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
    case "m":
      return actions.toggleMute;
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

export function useMailShortcuts(actions: MessageActions) {
  const composing = useAtomValue(composeAtom) !== null;
  const handle = useEffectEvent((event: KeyboardEvent) => {
    const run = shortcutFor(event, actions);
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
