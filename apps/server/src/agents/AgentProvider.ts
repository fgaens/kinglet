import type {
  AgentProviderKind,
  ApprovalDecision,
  ProviderStatus,
  RuntimeMode,
  UsageWindow,
} from "@kinglet/contracts";
import { Data, type Effect, type Stream } from "effect";

export class AgentProviderError extends Data.TaggedError("AgentProviderError")<{
  readonly reason: "unavailable" | "auth" | "protocol" | "interrupted";
  readonly message: string;
  readonly cause?: unknown;
}> {}

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly cumulative: boolean;
}

export type RuntimeEvent =
  | { readonly _tag: "SessionStarted"; readonly sessionId: string }
  | { readonly _tag: "TextDelta"; readonly messageId: string; readonly text: string }
  | { readonly _tag: "MessageCompleted"; readonly messageId: string; readonly text: string }
  | {
      readonly _tag: "ToolStarted";
      readonly callId: string;
      readonly name: string;
      readonly input: string;
    }
  | {
      readonly _tag: "ToolCompleted";
      readonly callId: string;
      readonly output: string | null;
      readonly failed: boolean;
    }
  | { readonly _tag: "UsageUpdated"; readonly windows: ReadonlyArray<UsageWindow> }
  | { readonly _tag: "TurnCompleted"; readonly usage: TokenUsage | null }
  | { readonly _tag: "Error"; readonly message: string };

export interface ApprovalRequest {
  readonly toolName: string;
  readonly detail: string;
}

export interface McpEndpoint {
  readonly name: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface TurnInput {
  readonly text: string;
  readonly cwd: string;
  readonly mode: RuntimeMode;
  readonly systemPrompt: string;
  readonly resumeSessionId: string | null;
  readonly mcp: McpEndpoint | null;
  readonly requestApproval: (request: ApprovalRequest) => Effect.Effect<ApprovalDecision>;
}

export interface UsageProbe {
  readonly plan: string | null;
  readonly windows: ReadonlyArray<UsageWindow>;
  readonly unavailable: string | null;
}

export interface AgentProviderAdapter {
  readonly kind: AgentProviderKind;
  readonly label: string;
  readonly status: Effect.Effect<ProviderStatus>;
  readonly usage: Effect.Effect<UsageProbe, AgentProviderError>;
  readonly runTurn: (input: TurnInput) => Stream.Stream<RuntimeEvent, AgentProviderError>;
}
