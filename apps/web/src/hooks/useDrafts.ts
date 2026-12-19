import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { DraftId, SavedDraft } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { useEffect, useEffectEvent, useRef } from "react";
import { connectionStateAtom } from "../rpc/client.ts";
import {
  composeFromSaved,
  draftStoreAtom,
  draftToReopen,
  environmentIdAtom,
  forgetOpenDraft,
} from "../state/drafts.ts";
import { composeAtom, getDraftAtom, noticeAtom } from "../state/mail.ts";

export const DRAFT_GONE_NOTICE = "This draft was sent or deleted";

export const useDraftStore = () => useAtomValue(draftStoreAtom);

export function useOpenDraft() {
  const store = useDraftStore();
  const setCompose = useAtomSet(composeAtom);
  const setNotice = useAtomSet(noticeAtom);
  const getDraft = useAtomSet(getDraftAtom, { mode: "promiseExit" });

  const show = (saved: SavedDraft, notice?: string) => {
    setCompose(composeFromSaved(store.adopt(saved)));
    if (notice !== undefined) setNotice({ id: Date.now(), text: notice });
  };

  const load = (id: DraftId) => getDraft({ payload: { id } });

  const open = async (id: DraftId) => {
    const exit = await load(id);
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      setNotice({
        id: Date.now(),
        text:
          error._tag === "Some" && error.value instanceof Error
            ? error.value.message
            : "Could not open the draft",
      });
      return false;
    }
    if (exit.value === null) {
      setNotice({ id: Date.now(), text: DRAFT_GONE_NOTICE });
      return false;
    }
    show(exit.value);
    return true;
  };

  return { show, load, open };
}

export function useDraftLifecycle() {
  const store = useDraftStore();
  useEffect(() => {
    const flushDrafts = () => store.flush();
    const hidden = () => {
      if (document.visibilityState === "hidden") void store.flush();
    };
    const leaving = () => void store.flush();
    window.kinglet = { ...window.kinglet, flushDrafts };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leaving);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leaving);
      if (window.kinglet?.flushDrafts === flushDrafts) window.kinglet = {};
    };
  }, [store]);
}

export function useDraftCopies() {
  const store = useDraftStore();
  const connection = useAtomValue(connectionStateAtom);
  const environmentId = useAtomValue(environmentIdAtom);
  useEffect(() => {
    if (connection === "connected" && environmentId !== null) void store.restore(environmentId);
  }, [store, connection, environmentId]);
}

export function useReopenDraft() {
  const drafts = useOpenDraft();
  const compose = useAtomValue(composeAtom);
  const started = useRef(false);
  const reopen = useEffectEvent(async () => {
    const id = draftToReopen();
    if (id === null) return;
    const exit = await drafts.load(id);
    if (Exit.isFailure(exit)) return;
    if (exit.value === null) {
      forgetOpenDraft();
      return;
    }
    if (compose === null) drafts.show(exit.value);
  });
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void reopen();
  }, []);
}
