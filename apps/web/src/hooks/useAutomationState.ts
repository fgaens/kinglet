import { useAtomValue } from "@effect/atom-react";
import {
  automationPause,
  type AssistantSettings,
  type AutomationState as HostState,
} from "@kinglet/contracts";
import { AsyncResult } from "effect/reactivity";
import { environmentAtom } from "../state/environment.ts";
import { usageAtom } from "../state/agents.ts";
import { useDefaultProvider } from "./useStartThread.ts";
import { useNow } from "./useNow.ts";

export type AutomationState =
  | { readonly _tag: "ready" }
  | { readonly _tag: "noAgent" }
  | { readonly _tag: "paused"; readonly reason: string };

export function automationStatus(
  host: HostState | undefined,
  available: boolean,
  pause: string | null,
): AutomationState {
  if (host?._tag === "held") {
    switch (host.hold._tag) {
      case "noAgent":
        return { _tag: "noAgent" };
      case "usageLimit":
        return { _tag: "paused", reason: host.hold.pause };
      case "agentError":
        return { _tag: "paused", reason: "The agent reported an error" };
    }
  }
  if (!available) return { _tag: "noAgent" };
  return pause === null ? { _tag: "ready" } : { _tag: "paused", reason: pause };
}

export function useAutomationState() {
  const provider = useDefaultProvider();
  const usage = AsyncResult.getOrElse(useAtomValue(usageAtom), () => []);
  const now = useNow(60_000);
  const pause =
    provider === null
      ? null
      : automationPause(usage.find((entry) => entry.provider === provider)?.windows ?? [], now);
  const host = useAtomValue(environmentAtom)?.health.automation.state;
  const automationState = automationStatus(host, provider !== null, pause);

  return { automationState, provider, now };
}

export function automationNotice(
  settings: AssistantSettings,
  state: AutomationState,
  replyLater: boolean,
) {
  if (replyLater && !settings.autoDraft) return null;
  if (!settings.autoTriage) {
    if (settings.autoDraft || settings.rules.some((rule) => rule.onNewMail))
      return "Automation paused · Turn on automatic triage";
    return null;
  }
  if (state._tag === "ready") return null;
  const label = replyLater ? "Drafts" : "Automation";
  return label + " paused · " + (state._tag === "noAgent" ? "Sign in to an agent" : state.reason);
}
