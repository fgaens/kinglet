import { type Duration, Layer } from "effect";
import { AccessTokens } from "./AccessTokens.ts";
import { AgentEvents } from "./AgentEvents.ts";
import { AgentProviders } from "./AgentProviders.ts";
import { AgentStore } from "./AgentStore.ts";
import { AgentMcp } from "./AgentMcp.ts";
import { AgentThreads } from "./AgentThreads.ts";
import { AgentUsage } from "./AgentUsage.ts";
import { MailAutomation, RECHECK_EVERY } from "./MailAutomation.ts";
import { MailRules } from "./MailRules.ts";
import { MailTriage } from "./MailTriage.ts";
import { OneShotTurns } from "./OneShotTurns.ts";
import { ReplyDrafts } from "./ReplyDrafts.ts";
import { SenderSuggestions } from "./SenderSuggestions.ts";
import { WritingStyle } from "./WritingStyle.ts";

export const agentLayer = <R>(
  providers: Layer.Layer<AgentProviders>,
  mcp: Layer.Layer<AgentMcp, never, R>,
  options: { readonly automationRecheck?: Duration.Input } = {},
) =>
  MailAutomation.layerWith({ recheckEvery: options.automationRecheck ?? RECHECK_EVERY }).pipe(
    Layer.provideMerge(MailRules.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        AgentThreads.layer,
        MailTriage.layer,
        SenderSuggestions.layer,
        ReplyDrafts.layer,
        WritingStyle.layer,
      ),
    ),
    Layer.provideMerge(OneShotTurns.layer),
    Layer.provideMerge(AgentUsage.layer),
    Layer.provideMerge(AccessTokens.layer),
    Layer.provideMerge(Layer.mergeAll(AgentStore.layer, AgentEvents.layer, providers, mcp)),
  );

export const AgentLive = agentLayer(AgentProviders.layer, AgentMcp.layer);
