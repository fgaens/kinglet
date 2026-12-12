import type { AgentProviderKind } from "@kinglet/contracts";
import { Context, Layer } from "effect";
import type { AgentProviderAdapter } from "./AgentProvider.ts";
import { ClaudeAdapter } from "./claude/ClaudeAdapter.ts";
import { CodexAdapter } from "./codex/CodexAdapter.ts";

export class AgentProviders extends Context.Service<
  AgentProviders,
  {
    readonly all: ReadonlyArray<AgentProviderAdapter>;
    readonly forKind: (kind: AgentProviderKind) => AgentProviderAdapter;
  }
>()("kinglet/agents/AgentProviders") {
  static readonly fromAdapters = (adapters: ReadonlyArray<AgentProviderAdapter>) =>
    Layer.succeed(
      AgentProviders,
      AgentProviders.of({
        all: adapters,
        forKind: (kind) => {
          const adapter = adapters.find((entry) => entry.kind === kind);
          if (adapter === undefined) throw new Error(`No agent provider ${kind}`);
          return adapter;
        },
      }),
    );

  static readonly layer = AgentProviders.fromAdapters([ClaudeAdapter, CodexAdapter]);
}
