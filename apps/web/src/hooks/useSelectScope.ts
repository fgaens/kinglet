import { useAtomSet } from "@effect/atom-react";
import type { MessageId, MessageListScope } from "@kinglet/contracts";
import {
  listViewAtom,
  openMailboxAtom,
  selectedMessageIdAtom,
  selectedScopeAtom,
} from "../state/mail.ts";

export function useSelectScope() {
  const setListView = useAtomSet(listViewAtom);
  const setScope = useAtomSet(selectedScopeAtom);
  const setSelectedMessage = useAtomSet(selectedMessageIdAtom);
  const openMailbox = useAtomSet(openMailboxAtom);
  return (next: MessageListScope, messageId: MessageId | null = null) => {
    setListView("messages");
    setScope(next);
    setSelectedMessage(messageId);
    if (next._tag === "mailbox") openMailbox({ payload: { mailboxId: next.mailboxId } });
  };
}
