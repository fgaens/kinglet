import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { AgentProviderKind, MessageId, RuntimeMode } from "@kinglet/contracts";
import { Cause, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import {
  assistantOpenAtom,
  createThreadAtom,
  providersAtom,
  selectedThreadIdAtom,
} from "../state/agents.ts";
import { noticeAtom } from "../state/mail.ts";
import { useAssistantAllowed } from "./useDevice.ts";

export const useDefaultProvider = (): AgentProviderKind | null => {
  const statuses = AsyncResult.getOrElse(useAtomValue(providersAtom), () => []);
  const allowed = useAssistantAllowed();
  if (!allowed) return null;
  return statuses.find((status) => status.installed && status.authenticated)?.kind ?? null;
};

export const useStartThread = () => {
  const create = useAtomSet(createThreadAtom, { mode: "promiseExit" });
  const setSelected = useAtomSet(selectedThreadIdAtom);
  const setOpen = useAtomSet(assistantOpenAtom);
  const setNotice = useAtomSet(noticeAtom);
  const fallback = useDefaultProvider();
  return async (input: {
    readonly text: string;
    readonly contextMessageId: MessageId | null;
    readonly provider?: AgentProviderKind | null;
    readonly mode?: RuntimeMode;
  }) => {
    const provider = input.provider ?? fallback;
    if (provider === null) return false;
    const exit = await create({
      payload: {
        provider,
        mode: input.mode ?? "approval-required",
        contextMessageId: input.contextMessageId,
        text: input.text,
      },
    });
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      setNotice({
        id: Date.now(),
        text: error._tag === "Some" ? error.value.message : "Could not start the assistant",
      });
      return false;
    }
    setSelected(exit.value.id);
    setOpen(true);
    return true;
  };
};
