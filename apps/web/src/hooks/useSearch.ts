import { useAtom, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { searchExit } from "../lib/search.ts";
import {
  emptySearch,
  listViewAtom,
  mailboxesAtom,
  searchFocusAtom,
  searchOriginAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
} from "../state/mail.ts";

export interface SearchControls {
  readonly active: boolean;
  readonly open: () => void;
  readonly close: () => void;
}

export function useSearch(): SearchControls {
  const [scope, setScope] = useAtom(selectedScopeAtom);
  const [listView, setListView] = useAtom(listViewAtom);
  const [messageId, setMessageId] = useAtom(selectedMessageIdAtom);
  const [origin, setOrigin] = useAtom(searchOriginAtom);
  const [focusRequest, setFocusRequest] = useAtom(searchFocusAtom);
  const mailboxes = AsyncResult.getOrElse(useAtomValue(mailboxesAtom), () => []);
  const active = listView === "messages" && scope._tag === "search";

  const open = () => {
    setFocusRequest(focusRequest + 1);
    if (active) return;
    setOrigin({ scope, listView, messageId });
    setScope(emptySearch());
    setListView("messages");
    setMessageId(null);
  };

  const close = () => {
    const back = searchExit(origin, mailboxes);
    setScope(back.scope);
    setListView(back.listView);
    setMessageId(back.messageId);
    setOrigin(null);
  };

  return { active, open, close };
}
