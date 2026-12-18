import { useAtomMount, useAtomSet, useAtomValue } from "@effect/atom-react";
import { notificationContent, type NotificationTarget } from "@kinglet/contracts";
import { useEffect } from "react";
import { assistantOpenAtom, selectedThreadIdAtom } from "../state/agents.ts";
import { listViewAtom, selectedMessageIdAtom, selectedScopeAtom } from "../state/mail.ts";
import {
  notificationEventsAtom,
  notificationsEnabledAtom,
  onAppNotification,
} from "../state/notifications.ts";
import { useAssistantAllowed } from "./useDevice.ts";

const windowInFront = () => document.visibilityState === "visible" && document.hasFocus();

export function useDesktopNotifications() {
  useAtomMount(notificationEventsAtom);
  const enabled = useAtomValue(notificationsEnabledAtom);
  const setListView = useAtomSet(listViewAtom);
  const setScope = useAtomSet(selectedScopeAtom);
  const setMessage = useAtomSet(selectedMessageIdAtom);
  const setAssistantOpen = useAtomSet(assistantOpenAtom);
  const setThread = useAtomSet(selectedThreadIdAtom);
  const assistantAllowed = useAssistantAllowed();

  useEffect(() => {
    if (!enabled) return;
    const open = (target: NotificationTarget) => {
      switch (target._tag) {
        case "message":
          setListView("messages");
          setMessage(target.messageId);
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
    return onAppNotification((notification) => {
      if (windowInFront() || Notification.permission !== "granted") return;
      for (const content of notificationContent(notification)) {
        if (!assistantAllowed && content.target._tag === "thread") continue;
        const shown = new Notification(content.title, {
          body: content.body,
          tag: content.tag,
          icon: "/icon.svg",
        });
        shown.addEventListener("click", () => {
          window.focus();
          open(content.target);
          shown.close();
        });
      }
    });
  }, [enabled, assistantAllowed, setListView, setScope, setMessage, setAssistantOpen, setThread]);
}
