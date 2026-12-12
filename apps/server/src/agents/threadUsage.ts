import type { ThreadUsage } from "@kinglet/contracts";
import type { TokenUsage } from "./AgentProvider.ts";

export interface UsageState extends ThreadUsage {
  readonly session: string | null;
  readonly lastInput: number;
  readonly lastOutput: number;
  readonly lastCost: number;
}

export const emptyUsage: UsageState = {
  inputTokens: 0,
  outputTokens: 0,
  costUsd: null,
  turns: 0,
  session: null,
  lastInput: 0,
  lastOutput: 0,
  lastCost: 0,
};

const addCost = (total: number | null, delta: number | null) =>
  delta === null ? total : (total ?? 0) + delta;

export const accumulateUsage = (
  state: UsageState,
  sessionId: string | null,
  reported: TokenUsage,
): UsageState => {
  if (!reported.cumulative) {
    return {
      ...state,
      inputTokens: state.inputTokens + reported.inputTokens,
      outputTokens: state.outputTokens + reported.outputTokens,
      costUsd: addCost(state.costUsd, reported.costUsd),
      turns: state.turns + 1,
    };
  }
  const reportedCost = reported.costUsd ?? 0;
  const reset =
    sessionId === null ||
    sessionId !== state.session ||
    reported.inputTokens < state.lastInput ||
    reported.outputTokens < state.lastOutput ||
    reportedCost < state.lastCost;
  const base = reset
    ? { input: 0, output: 0, cost: 0 }
    : { input: state.lastInput, output: state.lastOutput, cost: state.lastCost };
  return {
    inputTokens: state.inputTokens + reported.inputTokens - base.input,
    outputTokens: state.outputTokens + reported.outputTokens - base.output,
    costUsd: addCost(state.costUsd, reported.costUsd === null ? null : reportedCost - base.cost),
    turns: state.turns + 1,
    session: sessionId,
    lastInput: reported.inputTokens,
    lastOutput: reported.outputTokens,
    lastCost: reportedCost,
  };
};

export const parseUsageState = (json: string): UsageState => {
  try {
    const parsed = JSON.parse(json) as Partial<UsageState>;
    return { ...emptyUsage, ...parsed };
  } catch {
    return emptyUsage;
  }
};

export const publicUsage = (state: UsageState): ThreadUsage => ({
  inputTokens: state.inputTokens,
  outputTokens: state.outputTokens,
  costUsd: state.costUsd,
  turns: state.turns,
});
