import {
  TriageError,
  type AgentProviderKind,
  type IsoDateTime,
  type MessageId,
  type MessageTriage,
  type TriageRunResult,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Semaphore } from "effect";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailStore } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { AgentProviders } from "./AgentProviders.ts";
import { OneShotTurns } from "./OneShotTurns.ts";
import { TRIAGE_BATCH, parseTriage, triagePrompt, triageSystemPrompt } from "./triagePrompt.ts";

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const sync = yield* MailSync;
  const events = yield* MailEvents;
  const turns = yield* OneShotTurns;
  const settings = yield* ServerSettingsStore;
  const providers = yield* AgentProviders;
  const semaphore = Semaphore.makeUnsafe(1);

  const firstAvailable = Effect.findFirst(providers.all, (adapter) =>
    adapter.status.pipe(Effect.map((status) => status.installed && status.authenticated)),
  ).pipe(Effect.map(Option.map((adapter) => adapter.kind)));

  const summariesWithText = Effect.fn("MailTriage.summariesWithText")(function* (
    ids: ReadonlyArray<MessageId>,
  ) {
    const order = new Map(ids.map((id, index) => [id, index] as const));
    const load = store
      .getMessages(ids)
      .pipe(
        Effect.map((messages) =>
          messages
            .map((message) => message.summary)
            .toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)),
        ),
      );
    const stored = yield* load;
    const blank = stored.filter((summary) => summary.snippet === "");
    if (blank.length === 0) return stored;
    yield* Effect.forEach(
      blank,
      (summary) => sync.getDetail(summary.id, { markSeen: false }).pipe(Effect.ignore),
      { discard: true },
    );
    return yield* load;
  });

  const labelMissing = Effect.fn("MailTriage.labelMissing")(function* (
    ids: ReadonlyArray<MessageId>,
  ) {
    const stored = yield* store.triageAmong(ids);
    const missing = ids.filter((id) => !stored.has(id));
    if (missing.length === 0) return stored;
    const provider = yield* firstAvailable;
    if (Option.isNone(provider)) return stored;
    const summaries = yield* summariesWithText(missing);
    const outcome = yield* turns.run(provider.value, {
      text: triagePrompt(summaries),
      systemPrompt: triageSystemPrompt,
    });
    const triagedAt = new Date().toISOString() as IsoDateTime;
    const labels = parseTriage(
      outcome.text,
      summaries.map((summary) => summary.id),
    ).map((label): MessageTriage => ({ ...label, provider: provider.value, triagedAt }));
    if (labels.length === 0) return stored;
    yield* store.saveTriage(labels);
    yield* events.publish({ _tag: "TriageChanged" });
    return new Map([...stored, ...labels.map((label) => [label.messageId, label] as const)]);
  });

  const labelsFor = (ids: ReadonlyArray<MessageId>) =>
    Effect.gen(function* () {
      const stored = yield* store.triageAmong(ids);
      if (ids.every((id) => stored.has(id))) return stored;
      return yield* semaphore.withPermits(1)(labelMissing(ids));
    });

  const runOnce = Effect.fn("MailTriage.run")(function* (provider: AgentProviderKind) {
    const toTriageError = (error: {
      readonly reason: TriageError["reason"];
      readonly message: string;
    }) => new TriageError({ reason: error.reason, message: error.message });
    yield* turns.available(provider).pipe(Effect.mapError(toTriageError));
    const options = { hideScreened: (yield* settings.get).screener.enabled };
    const batch = yield* store.untriagedInbox(TRIAGE_BATCH, options);
    if (batch.length === 0) return { triaged: 0, remaining: 0 } satisfies TriageRunResult;
    const summaries = yield* summariesWithText(batch.map((message) => message.summary.id));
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
    labelsFor,
    firstAvailable,
    run: (provider: AgentProviderKind) => semaphore.withPermits(1)(runOnce(provider)),
  };
});

export class MailTriage extends Context.Service<MailTriage, Effect.Success<typeof make>>()(
  "kinglet/agents/MailTriage",
) {
  static readonly layer = Layer.effect(MailTriage, make);
}
