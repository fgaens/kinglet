import { Layer } from "effect";
import { AgentEvents } from "./AgentEvents.ts";
import { AgentProviders } from "./AgentProviders.ts";
import { AgentStore } from "./AgentStore.ts";
import { AgentMcp } from "./AgentMcp.ts";
import { AgentThreads } from "./AgentThreads.ts";
import { AgentUsage } from "./AgentUsage.ts";
import { MailTriage } from "./MailTriage.ts";

export const agentLayer = <R>(
  providers: Layer.Layer<AgentProviders>,
  mcp: Layer.Layer<AgentMcp, never, R>,
) =>
  Layer.mergeAll(AgentThreads.layer, MailTriage.layer).pipe(
    Layer.provideMerge(AgentUsage.layer),
    Layer.provideMerge(Layer.mergeAll(AgentStore.layer, AgentEvents.layer, providers, mcp)),
  );

export const AgentLive = agentLayer(AgentProviders.layer, AgentMcp.layer);
