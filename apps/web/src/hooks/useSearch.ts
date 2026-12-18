import { useAtom, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { originForSearch, searchExit } from "../lib/search.ts";
import {
  emptySearch,
  listViewAtom,
  mailboxesAtom,
  searchFocusAtom,
  searchOriginAtom,
  searchResetAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
} from "../state/mail.ts";

export interface SearchControls {
  readonly active: boolean;
  readonly open: () => void;
  readonly close: () => void;
  readonly searchFor: (query: string) => void;
}

export function useSearch(): SearchControls {
  const [scope, setScope] = useAtom(selectedScopeAtom);
  const [listView, setListView] = useAtom(listViewAtom);
  const [messageId, setMessageId] = useAtom(selectedMessageIdAtom);
  const [origin, setOrigin] = useAtom(searchOriginAtom);
  const [focusRequest, setFocusRequest] = useAtom(searchFocusAtom);
  const [reset, setReset] = useAtom(searchResetAtom);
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

  const searchFor = (query: string) => {
    setFocusRequest(focusRequest + 1);
    setOrigin(originForSearch(active, origin, { scope, listView, messageId }));
    setScope({ ...emptySearch(), query });
    setListView("messages");
    setMessageId(null);
    setReset(reset + 1);
  };

  return { active, open, close, searchFor };
}
