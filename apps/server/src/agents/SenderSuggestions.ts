import {
  ScreenerError,
  type AgentProviderKind,
  type IsoDateTime,
  type ScreenerSuggestResult,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Semaphore } from "effect";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailScreener } from "../mail/MailScreener.ts";
import { SenderStore } from "../mail/SenderStore.ts";
import { OneShotTurns } from "./OneShotTurns.ts";
import {
  SUGGESTION_BATCH,
  parseSuggestions,
  screenerPrompt,
  screenerSystemPrompt,
} from "./screenerPrompt.ts";

const make = Effect.gen(function* () {
  const senders = yield* SenderStore;
  const screener = yield* MailScreener;
  const events = yield* MailEvents;
  const turns = yield* OneShotTurns;
  const semaphore = Semaphore.makeUnsafe(1);

  const toScreenerError = (error: {
    readonly reason: "unavailable" | "failed";
    readonly message: string;
  }) => new ScreenerError({ reason: error.reason, message: error.message });

  const runOnce = Effect.fn("SenderSuggestions.run")(function* (provider: AgentProviderKind) {
    yield* screener.requireEnabled;
    yield* turns.available(provider).pipe(Effect.mapError(toScreenerError));
    const batch = yield* senders.unsuggestedPending(SUGGESTION_BATCH);
    if (batch.length === 0) return { suggested: 0, remaining: 0 } satisfies ScreenerSuggestResult;
    const outcome = yield* turns
      .run(provider, { text: screenerPrompt(batch), systemPrompt: screenerSystemPrompt })
      .pipe(Effect.mapError(toScreenerError));
    const suggestions = parseSuggestions(
      outcome.text,
      batch.map((sender) => sender.address),
    );
    if (suggestions.length === 0) {
      return yield* new ScreenerError({
        reason: outcome.error === null ? "invalidAnswer" : "failed",
        message: outcome.error ?? `${outcome.label} did not return usable suggestions`,
      });
    }
    const suggestedAt = new Date().toISOString() as IsoDateTime;
    yield* senders.saveSuggestions(
      suggestions.map((suggestion) => ({ ...suggestion, provider, suggestedAt })),
    );
    yield* events.publish({ _tag: "ScreenerChanged" });
    const remaining = yield* senders.countUnsuggestedPending;
    return { suggested: suggestions.length, remaining } satisfies ScreenerSuggestResult;
  });

  return {
    run: (provider: AgentProviderKind) => semaphore.withPermits(1)(runOnce(provider)),
  };
});

export class SenderSuggestions extends Context.Service<
  SenderSuggestions,
  Effect.Success<typeof make>
>()("kinglet/agents/SenderSuggestions") {
  static readonly layer = Layer.effect(SenderSuggestions, make);
}
