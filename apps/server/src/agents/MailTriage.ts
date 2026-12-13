import {
  TriageError,
  type AgentProviderKind,
  type IsoDateTime,
  type TriageRunResult,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Semaphore } from "effect";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailStore } from "../mail/MailStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { OneShotTurns } from "./OneShotTurns.ts";
import { TRIAGE_BATCH, parseTriage, triagePrompt, triageSystemPrompt } from "./triagePrompt.ts";

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const events = yield* MailEvents;
  const turns = yield* OneShotTurns;
  const settings = yield* ServerSettingsStore;
  const semaphore = Semaphore.makeUnsafe(1);

  const runOnce = Effect.fn("MailTriage.run")(function* (provider: AgentProviderKind) {
    const toTriageError = (error: {
      readonly reason: TriageError["reason"];
      readonly message: string;
    }) => new TriageError({ reason: error.reason, message: error.message });
    yield* turns.available(provider).pipe(Effect.mapError(toTriageError));
    const options = { hideScreened: (yield* settings.get).screener.enabled };
    const batch = yield* store.untriagedInbox(TRIAGE_BATCH, options);
    if (batch.length === 0) return { triaged: 0, remaining: 0 } satisfies TriageRunResult;
    const summaries = batch.map((message) => message.summary);
    const outcome = yield* turns
      .run(provider, { text: triagePrompt(summaries), systemPrompt: triageSystemPrompt })
      .pipe(Effect.mapError(toTriageError));
    const labels = parseTriage(
      outcome.text,
      summaries.map((summary) => summary.id),
    );
    if (labels.length === 0) {
      return yield* new TriageError({
        reason: outcome.error === null ? "invalidAnswer" : "failed",
        message: outcome.error ?? `${outcome.label} did not return usable labels`,
      });
    }
    const triagedAt = new Date().toISOString() as IsoDateTime;
    yield* store.saveTriage(labels.map((label) => ({ ...label, provider, triagedAt })));
    yield* events.publish({ _tag: "TriageChanged" });
    const remaining = yield* store.countUntriagedInbox(options);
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
