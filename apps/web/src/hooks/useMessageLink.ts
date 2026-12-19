import { useAtomSet } from "@effect/atom-react";
import type { MessageId } from "@kinglet/contracts";
import { useEffect, useRef } from "react";
import { currentRoute, messageHash, replaceHash } from "../lib/history.ts";
import { isCompact } from "../lib/layout.ts";
import {
  listViewAtom,
  locateMessageAtom,
  noticeAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
} from "../state/mail.ts";
import { openLocated } from "./useDesktopNotifications.ts";

export function useMessageLink() {
  const setListView = useAtomSet(listViewAtom);
  const setScope = useAtomSet(selectedScopeAtom);
  const setMessage = useAtomSet(selectedMessageIdAtom);
  const setNotice = useAtomSet(noticeAtom);
  const locate = useAtomSet(locateMessageAtom, { mode: "promiseExit" });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const route = currentRoute();
    if (route._tag !== "message") return;
    const requested = route.messageId;
    setListView("messages");
    void locate({ payload: { messageId: requested } }).then((located) => {
      const outcome: { opened: MessageId | null } = { opened: null };
      openLocated(requested, located, {
        setScope,
        setMessage: (messageId) => {
          outcome.opened = messageId;
          setMessage(messageId);
        },
        note: (text) => setNotice({ id: Date.now(), text }),
      });
      const still = currentRoute();
      if (still._tag !== "message" || still.messageId !== requested) return;
      if (outcome.opened === null) replaceHash("");
      else if (isCompact() && outcome.opened !== requested)
        replaceHash(messageHash(outcome.opened));
    });
  }, [locate, setListView, setScope, setMessage, setNotice]);
}
