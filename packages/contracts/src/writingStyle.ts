import * as Schema from "effect/Schema";
import { AgentProviderKind } from "./agents.ts";

export const WritingStyleInput = Schema.Struct({
  provider: AgentProviderKind,
});
export type WritingStyleInput = typeof WritingStyleInput.Type;

export const WritingStyleResult = Schema.Struct({
  style: Schema.String,
  samples: Schema.Int,
});
export type WritingStyleResult = typeof WritingStyleResult.Type;

export class WritingStyleError extends Schema.TaggedError<WritingStyleError>()(
  "WritingStyleError",
  {
    reason: Schema.Literals(["unavailable", "failed", "invalidAnswer", "noSamples"]),
    message: Schema.String,
  },
) {}
