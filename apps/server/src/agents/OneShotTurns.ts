import type { AgentProviderKind } from "@kinglet/contracts";
import { Context, Data, Effect, Layer, Stream } from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { ServerConfig } from "../config/ServerConfig.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import type { RuntimeEvent } from "./AgentProvider.ts";
import { AgentProviders } from "./AgentProviders.ts";
import { AgentUsage } from "./AgentUsage.ts";
import { withInstructions } from "./prompts.ts";

export class OneShotError extends Data.TaggedError("OneShotError")<{
  readonly reason: "unavailable" | "failed";
  readonly message: string;
}> {}

export interface OneShotOutcome {
  readonly text: string;
  readonly error: string | null;
  readonly label: string;
}

const make = Effect.gen(function* () {
  const providers = yield* AgentProviders;
  const usage = yield* AgentUsage;
  const config = yield* ServerConfig;
  const settings = yield* ServerSettingsStore;

  const workspace = NodePath.join(config.homeDir, "agent-workspace");
  yield* Effect.sync(() => NodeFs.mkdirSync(workspace, { recursive: true, mode: 0o700 }));

  const collect =
    (provider: AgentProviderKind) =>
    (
      outcome: Omit<OneShotOutcome, "label">,
      event: RuntimeEvent,
    ): Effect.Effect<Omit<OneShotOutcome, "label">> => {
      switch (event._tag) {
        case "MessageCompleted":
          return Effect.succeed({ ...outcome, text: `${outcome.text}\n${event.text}` });
        case "Error":
          return Effect.succeed({ ...outcome, error: event.message });
        case "UsageUpdated":
          return usage.update(provider, event.windows).pipe(Effect.as(outcome));
        default:
          return Effect.succeed(outcome);
      }
    };

  const available = Effect.fn("OneShotTurns.available")(function* (provider: AgentProviderKind) {
    const status = yield* providers.forKind(provider).status;
    if (!status.installed || !status.authenticated) {
      return yield* new OneShotError({
        reason: "unavailable",
        message: status.message ?? `${status.label} is not available`,
      });
    }
    return status;
  });

  const run = Effect.fn("OneShotTurns.run")(function* (
    provider: AgentProviderKind,
    input: { readonly text: string; readonly systemPrompt: string },
  ) {
    const adapter = providers.forKind(provider);
    const status = yield* available(provider);
    const { instructions } = (yield* settings.get).assistant;
    const outcome = yield* adapter
      .runTurn({
        text: input.text,
        cwd: workspace,
        mode: "approval-required",
        systemPrompt: withInstructions(input.systemPrompt, instructions),
        resumeSessionId: null,
        mcp: null,
        requestApproval: () => Effect.succeed("decline"),
      })
      .pipe(
        Stream.runFoldEffect(
          () => ({ text: "", error: null }) as Omit<OneShotOutcome, "label">,
          collect(provider),
        ),
        Effect.timeout("3 minutes"),
        Effect.mapError(
          (error) =>
            new OneShotError({
              reason: "failed",
              message:
                error._tag === "AgentProviderError"
                  ? error.message
                  : `${status.label} did not answer in time`,
            }),
        ),
      );
    return { ...outcome, label: status.label } satisfies OneShotOutcome;
  });

  return { available, run };
});

export class OneShotTurns extends Context.Service<OneShotTurns, Effect.Success<typeof make>>()(
  "kinglet/agents/OneShotTurns",
) {
  static readonly layer = Layer.effect(OneShotTurns, make);
}
