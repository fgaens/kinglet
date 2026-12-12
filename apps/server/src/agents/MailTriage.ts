import {
  TriageError,
  type AgentProviderKind,
  type IsoDateTime,
  type TriageRunResult,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Semaphore, Stream } from "effect";
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { ServerConfig } from "../config/ServerConfig.ts";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailStore } from "../mail/MailStore.ts";
import type { RuntimeEvent } from "./AgentProvider.ts";
import { AgentProviders } from "./AgentProviders.ts";
import { AgentUsage } from "./AgentUsage.ts";
import { TRIAGE_BATCH, parseTriage, triagePrompt, triageSystemPrompt } from "./triagePrompt.ts";

interface TurnOutcome {
  readonly text: string;
  readonly error: string | null;
}

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const events = yield* MailEvents;
  const providers = yield* AgentProviders;
  const usage = yield* AgentUsage;
  const config = yield* ServerConfig;
  const semaphore = Semaphore.makeUnsafe(1);

  const workspace = NodePath.join(config.homeDir, "agent-workspace");
  yield* Effect.sync(() => NodeFs.mkdirSync(workspace, { recursive: true, mode: 0o700 }));

  const collect =
    (provider: AgentProviderKind) =>
    (outcome: TurnOutcome, event: RuntimeEvent): Effect.Effect<TurnOutcome> => {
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

  const runOnce = Effect.fn("MailTriage.run")(function* (provider: AgentProviderKind) {
    const adapter = providers.forKind(provider);
    const status = yield* adapter.status;
    if (!status.installed || !status.authenticated) {
      return yield* new TriageError({
        reason: "unavailable",
        message: status.message ?? `${status.label} is not available`,
      });
    }
    const batch = yield* store.untriagedInbox(TRIAGE_BATCH);
    if (batch.length === 0) return { triaged: 0, remaining: 0 } satisfies TriageRunResult;
    const summaries = batch.map((message) => message.summary);
    const outcome = yield* adapter
      .runTurn({
        text: triagePrompt(summaries),
        cwd: workspace,
        mode: "approval-required",
        systemPrompt: triageSystemPrompt,
        resumeSessionId: null,
        mcp: null,
        requestApproval: () => Effect.succeed("decline"),
      })
      .pipe(
        Stream.runFoldEffect(() => ({ text: "", error: null }) as TurnOutcome, collect(provider)),
        Effect.timeout("3 minutes"),
        Effect.mapError(
          (error) =>
            new TriageError({
              reason: "failed",
              message:
                error._tag === "AgentProviderError"
                  ? error.message
                  : `${status.label} did not answer in time`,
            }),
        ),
      );
    const labels = parseTriage(
      outcome.text,
      summaries.map((summary) => summary.id),
    );
    if (labels.length === 0) {
      return yield* new TriageError({
        reason: outcome.error === null ? "invalidAnswer" : "failed",
        message: outcome.error ?? `${status.label} did not return usable labels`,
      });
    }
    const triagedAt = new Date().toISOString() as IsoDateTime;
    yield* store.saveTriage(labels.map((label) => ({ ...label, provider, triagedAt })));
    yield* events.publish({ _tag: "TriageChanged" });
    const remaining = yield* store.countUntriagedInbox;
    return { triaged: labels.length, remaining } satisfies TriageRunResult;
  });

  return {
    list: store.listTriage,
    run: (provider: AgentProviderKind) => semaphore.withPermits(1)(runOnce(provider)),
  };
});

export class MailTriage extends Context.Service<MailTriage, Effect.Success<typeof make>>()(
  "kinglet/agents/MailTriage",
) {
  static readonly layer = Layer.effect(MailTriage, make);
}
