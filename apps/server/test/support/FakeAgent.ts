import type { AgentProviderKind } from "@nai/contracts";
import { Effect, Stream } from "effect";
import type {
  AgentProviderAdapter,
  AgentProviderError,
  RuntimeEvent,
  TurnInput,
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
      { _tag: "TurnCompleted", usage: { inputTokens: 10, outputTokens: 5 } },
    ]);

export class FakeAgent {
  readonly turns: Array<TurnInput> = [];
  readonly kind: AgentProviderKind;
  readonly adapter: AgentProviderAdapter;
  script: Script;
  installed = true;
  authenticated = true;

  constructor(kind: AgentProviderKind, script: Script) {
    this.kind = kind;
    this.script = script;
    const label = kind === "claude" ? "Claude" : "Codex";
    this.adapter = {
      kind,
      label,
      status: Effect.sync(() => ({
        kind,
        label,
        installed: this.installed,
        authenticated: this.authenticated,
        version: "1.0.0",
        message: this.installed ? (this.authenticated ? null : "Sign in first") : "Not installed",
      })),
      runTurn: (input) =>
        Stream.suspend(() => {
          this.turns.push(input);
          return this.script(input, this.turns.length);
        }),
    };
  }
}
