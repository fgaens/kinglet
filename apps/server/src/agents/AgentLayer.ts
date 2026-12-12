import { Layer } from "effect";
import { AgentEvents } from "./AgentEvents.ts";
import { AgentProviders } from "./AgentProviders.ts";
import { AgentStore } from "./AgentStore.ts";
import { AgentMcp, AgentThreads } from "./AgentThreads.ts";

export const agentLayer = (
  providers: Layer.Layer<AgentProviders>,
  mcp: Layer.Layer<AgentMcp> = AgentMcp.none,
) =>
  AgentThreads.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(AgentStore.layer, AgentEvents.layer, providers, mcp)),
  );

export const AgentLive = agentLayer(AgentProviders.layer);
