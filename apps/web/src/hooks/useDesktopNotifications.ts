import { useAtomMount, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  notificationContent,
  type MessageId,
  type MessageListScope,
  type MessageLocation,
  type NotificationTarget,
} from "@kinglet/contracts";
import { Exit } from "effect";
import { useEffect, useRef } from "react";
import { assistantOpenAtom, selectedThreadIdAtom } from "../state/agents.ts";
import {
  listViewAtom,
  locateMessageAtom,
  noticeAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
} from "../state/mail.ts";
import {
  notificationEventsAtom,
  notificationsEnabledAtom,
  onAppNotification,
} from "../state/notifications.ts";
import { useAssistantAllowed } from "./useDevice.ts";

const windowInFront = () => document.visibilityState === "visible" && document.hasFocus();

export const GONE_TEXT = "This message is no longer in Kinglet";

export const locationNote = (location: MessageLocation) => {
  switch (location._tag) {
    case "found":
      return null;
    case "moved":
      return location.by === null
        ? `Moved to ${location.mailboxName}`
        : `Moved to ${location.mailboxName} by ${location.by}`;
    case "gone":
      return GONE_TEXT;
  }
};

export interface LocatedHandlers {
  readonly setScope: (scope: MessageListScope) => void;
  readonly setMessage: (messageId: MessageId) => void;
  readonly note: (text: string) => void;
}

export const openLocated = (
  requested: MessageId,
  located: Exit.Exit<MessageLocation, unknown>,
  handlers: LocatedHandlers,
) => {
  if (Exit.isFailure(located)) {
    handlers.setMessage(requested);
    return;
  }
  const location = located.value;
  if (location._tag === "moved")
    handlers.setScope({ _tag: "mailbox", mailboxId: location.mailboxId });
  if (location._tag !== "gone") handlers.setMessage(location.messageId);
  const note = locationNote(location);
  if (note !== null) handlers.note(note);
};

export function useDesktopNotifications() {
  useAtomMount(notificationEventsAtom);
  const enabled = useAtomValue(notificationsEnabledAtom);
  const setListView = useAtomSet(listViewAtom);
  const setScope = useAtomSet(selectedScopeAtom);
  const setMessage = useAtomSet(selectedMessageIdAtom);
  const setNotice = useAtomSet(noticeAtom);
  const locate = useAtomSet(locateMessageAtom, { mode: "promiseExit" });
  const setAssistantOpen = useAtomSet(assistantOpenAtom);
  const setThread = useAtomSet(selectedThreadIdAtom);
  const assistantAllowed = useAssistantAllowed();
  const shownRef = useRef(new Map<string, Notification>());

  useEffect(() => {
    if (!enabled) return;
    const open = async (target: NotificationTarget) => {
      switch (target._tag) {
        case "message":
          setListView("messages");
          openLocated(
            target.messageId,
            await locate({ payload: { messageId: target.messageId } }),
            {
              setScope,
              setMessage,
              note: (text) => setNotice({ id: Date.now(), text }),
            },
          );
          return;
        case "inbox":
          setListView("messages");
          setScope({ _tag: "allInboxes" });
          return;
        case "thread":
          setAssistantOpen(true);
          setThread(target.threadId);
          return;
      }
    };
    const held = shownRef.current;
    const forget = (tag: string, shown: Notification) => {
      if (held.get(tag) === shown) held.delete(tag);
    };
    return onAppNotification((notification) => {
      if (notification._tag === "AlertWithdrawn") {
        for (const messageId of notification.messageIds) {
          const tag = `message:${messageId}`;
          const shown = held.get(tag);
          if (shown === undefined) continue;
          held.delete(tag);
          shown.close();
        }
        return;
      }
      if (windowInFront() || Notification.permission !== "granted") return;
      for (const content of notificationContent(notification)) {
        if (!assistantAllowed && content.target._tag === "thread") continue;
        const shown = new Notification(content.title, {
          body: content.body,
          tag: content.tag,
          icon: "/icon.svg",
        });
        held.set(content.tag, shown);
        shown.addEventListener("close", () => forget(content.tag, shown));
        shown.addEventListener("click", () => {
          forget(content.tag, shown);
          window.focus();
          void open(content.target);
          shown.close();
        });
      }
    });
  }, [
    enabled,
    assistantAllowed,
    locate,
    setListView,
    setScope,
    setMessage,
    setNotice,
    setAssistantOpen,
    setThread,
  ]);
}
