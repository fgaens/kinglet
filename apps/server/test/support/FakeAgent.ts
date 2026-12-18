import type { AgentProviderKind } from "@kinglet/contracts";
import { Effect, Stream } from "effect";
import type {
  AgentProviderAdapter,
  AgentProviderError,
  RuntimeEvent,
  TurnInput,
  UsageProbe,
} from "../../src/agents/AgentProvider.ts";

export type Script = (
  input: TurnInput,
  turn: number,
) => Stream.Stream<RuntimeEvent, AgentProviderError>;

export const reply =
  (sessionId: string, ...chunks: ReadonlyArray<string>): Script =>
  () =>
    Stream.fromIterable<RuntimeEvent>([
      { _tag: "SessionStarted", sessionId },
      ...chunks.map((text): RuntimeEvent => ({ _tag: "TextDelta", messageId: "m1", text })),
      { _tag: "MessageCompleted", messageId: "m1", text: chunks.join("") },
      {
        _tag: "TurnCompleted",
        usage: { inputTokens: 10, outputTokens: 5, costUsd: null, cumulative: false },
      },
    ]);

export class FakeAgent {
  readonly turns: Array<TurnInput> = [];
  readonly kind: AgentProviderKind;
  readonly adapter: AgentProviderAdapter;
  script: Script;
  installed = true;
  authenticated = true;
  usageProbe: Effect.Effect<UsageProbe, AgentProviderError> = Effect.succeed({
    plan: null,
    windows: [],
    unavailable: null,
  });
  usageCalls = 0;
  statusCalls = 0;

  constructor(kind: AgentProviderKind, script: Script) {
    this.kind = kind;
    this.script = script;
    const label = kind === "claude" ? "Claude" : "Codex";
    this.adapter = {
      kind,
      label,
      status: Effect.sync(() => {
        this.statusCalls++;
        return {
          kind,
          label,
          installed: this.installed,
          authenticated: this.authenticated,
          version: "1.0.0",
          message: this.installed ? (this.authenticated ? null : "Sign in first") : "Not installed",
        };
      }),
      usage: Effect.suspend(() => {
        this.usageCalls++;
        return this.usageProbe;
      }),
      runTurn: (input) =>
        Stream.suspend(() => {
          this.turns.push(input);
          return this.script(input, this.turns.length);
        }),
    };
  }
}
