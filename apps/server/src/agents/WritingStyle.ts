import {
  WritingStyleError,
  bodyAsText,
  type AgentProviderKind,
  type WritingStyleResult,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Semaphore } from "effect";
import { MailStore, type StoredMailbox } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";
import { parseMessage } from "../mail/parseMessage.ts";
import { OneShotTurns } from "./OneShotTurns.ts";
import {
  STYLE_CANDIDATES,
  STYLE_SAMPLES,
  STYLE_SOURCE_MAX_BYTES,
  cleanStyle,
  toSample,
  writingStylePrompt,
  writingStyleSystemPrompt,
  type StyleSample,
} from "./writingStylePrompt.ts";

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const sync = yield* MailSync;
  const turns = yield* OneShotTurns;
  const semaphore = Semaphore.makeUnsafe(1);

  const newestSent = (mailbox: StoredMailbox) =>
    sync
      .withConnection(mailbox.accountId, (connection) =>
        Effect.gen(function* () {
          const headers = (yield* connection.fetchNewest(mailbox.path, STYLE_CANDIDATES)).filter(
            (header) => header.size <= STYLE_SOURCE_MAX_BYTES,
          );
          const sources = yield* connection.fetchSource(
            mailbox.path,
            headers.map((header) => header.uid),
          );
          return headers.map((header) => ({ header, source: sources.get(header.uid) }));
        }),
      )
      .pipe(
        Effect.match({
          onSuccess: (messages) => ({ messages, failure: null as string | null }),
          onFailure: (error) => ({ messages: [], failure: error.message }),
        }),
      );

  const collectSamples = Effect.fn("WritingStyle.collectSamples")(function* () {
    const sentFolders = (yield* store.listMailboxes()).filter((mailbox) => mailbox.role === "sent");
    const fetched = yield* Effect.forEach(sentFolders, newestSent);
    const failure = fetched.find((result) => result.failure !== null)?.failure ?? null;
    const newest = fetched
      .flatMap((result) => result.messages)
      .toSorted((a, b) => b.header.date.getTime() - a.header.date.getTime())
      .slice(0, STYLE_CANDIDATES);
    const samples: Array<StyleSample> = [];
    for (const { header, source } of newest) {
      if (samples.length === STYLE_SAMPLES) break;
      if (source === undefined) continue;
      const parsed = yield* Effect.tryPromise(() => parseMessage(source)).pipe(Effect.option);
      if (Option.isNone(parsed)) continue;
      const sample = toSample({
        to: header.to,
        subject: header.subject,
        text: bodyAsText(parsed.value.body),
      });
      if (sample !== null) samples.push(sample);
    }
    return { samples, failure };
  });

  const learnOnce = Effect.fn("WritingStyle.learn")(function* (provider: AgentProviderKind) {
    const toError = (error: {
      readonly reason: "unavailable" | "failed";
      readonly message: string;
    }) => new WritingStyleError({ reason: error.reason, message: error.message });
    yield* turns.available(provider).pipe(Effect.mapError(toError));
    const { samples, failure } = yield* collectSamples();
    if (samples.length === 0) {
      return yield* failure === null
        ? new WritingStyleError({
            reason: "noSamples",
            message: "There is no sent mail to learn from yet",
          })
        : new WritingStyleError({ reason: "failed", message: failure });
    }
    const outcome = yield* turns
      .run(provider, { text: writingStylePrompt(samples), systemPrompt: writingStyleSystemPrompt })
      .pipe(Effect.mapError(toError));
    const style = cleanStyle(outcome.text);
    if (style === "") {
      return yield* new WritingStyleError({
        reason: outcome.error === null ? "invalidAnswer" : "failed",
        message: outcome.error ?? `${outcome.label} did not return a writing style`,
      });
    }
    return { style, samples: samples.length } satisfies WritingStyleResult;
  });

  return {
    learn: (provider: AgentProviderKind) => semaphore.withPermits(1)(learnOnce(provider)),
  };
});

export class WritingStyle extends Context.Service<WritingStyle, Effect.Success<typeof make>>()(
  "kinglet/agents/WritingStyle",
) {
  static readonly layer = Layer.effect(WritingStyle, make);
}
