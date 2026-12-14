import {
  ReplyLaterError,
  bodyAsText,
  type AgentProviderKind,
  type IsoDateTime,
  type ReplyLaterId,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Queue, Ref } from "effect";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailStore } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";
import { ReplyLater } from "../mail/ReplyLater.ts";
import { ReplyLaterStore } from "../mail/ReplyLaterStore.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { OneShotTurns } from "./OneShotTurns.ts";
import { withWritingStyle } from "./prompts.ts";
import {
  EARLIER_MESSAGES,
  cleanDraft,
  replyDraftPrompt,
  replyDraftSystemPrompt,
} from "./replyDraftPrompt.ts";

const now = () => new Date().toISOString() as IsoDateTime;

const make = Effect.gen(function* () {
  const store = yield* MailStore;
  const entries = yield* ReplyLaterStore;
  const replyLater = yield* ReplyLater;
  const sync = yield* MailSync;
  const events = yield* MailEvents;
  const turns = yield* OneShotTurns;
  const settings = yield* ServerSettingsStore;
  const queue = yield* Queue.unbounded<ReplyLaterId>();
  const running = yield* Ref.make<ReplyLaterId | null>(null);
  const guards = new Map<ReplyLaterId, Effect.Effect<string | null>>();

  yield* entries.clearPendingDrafts(null);

  const generate = (id: ReplyLaterId) =>
    Effect.gen(function* () {
      const found = yield* entries.getRow(id);
      if (Option.isNone(found)) return;
      const row = found.value;
      if (row.draft?.status !== "pending") return;
      const provider = row.draft.provider;
      const finish = (result: { readonly text: string; readonly error: string | null }) =>
        entries
          .setDraftResult(id, {
            status: result.error === null ? "ready" : "failed",
            text: result.text,
            error: result.error,
            draftFor: row.targetHeader,
            at: now(),
          })
          .pipe(Effect.andThen(replyLater.changed));
      if (row.target === null) {
        return yield* finish({ text: "", error: "This conversation is no longer available" });
      }
      const target = yield* sync.getDetail(row.target, { markSeen: false }).pipe(Effect.option);
      if (Option.isNone(target)) {
        return yield* finish({ text: "", error: "Could not load the message to reply to" });
      }
      const account = yield* store.getAccount(row.accountId);
      const members = (yield* entries.members).get(id) ?? [];
      const others = (yield* store.getMessages(members.filter((member) => member !== row.target)))
        .filter((message) => message.summary.date <= target.value.summary.date)
        .toSorted((a, b) => b.summary.date.localeCompare(a.summary.date))
        .slice(0, EARLIER_MESSAGES)
        .toReversed();
      const earlier = yield* Effect.forEach(others, (message) =>
        store.getBody(message.summary.id).pipe(
          Effect.map((body) => ({
            from: message.summary.from[0],
            date: message.summary.date,
            text: Option.match(body, {
              onNone: () => message.summary.snippet,
              onSome: (value) => bodyAsText(value),
            }),
          })),
        ),
      );
      const user = Option.match(account, {
        onNone: () => ({ name: "", address: "" }),
        onSome: (value) => ({ name: value.displayName, address: value.email }),
      });
      const { writingStyle } = (yield* settings.get).assistant;
      const outcome = yield* turns
        .run(provider, {
          text: replyDraftPrompt({
            user,
            target: target.value,
            earlier,
            signature: Option.match(account, { onNone: () => "", onSome: (a) => a.signature }),
          }),
          systemPrompt: withWritingStyle(replyDraftSystemPrompt, writingStyle),
        })
        .pipe(
          Effect.map((result) => {
            const text = cleanDraft(result.text);
            return text === ""
              ? { text: "", error: result.error ?? `${result.label} did not return a draft` }
              : { text, error: null };
          }),
          Effect.catch((error) => Effect.succeed({ text: "", error: error.message })),
        );
      yield* finish(outcome);
    }).pipe(
      Effect.catchDefect((defect) =>
        entries
          .setDraftResult(id, {
            status: "failed",
            text: "",
            error: "Drafting failed",
            draftFor: null,
            at: now(),
          })
          .pipe(
            Effect.andThen(replyLater.changed),
            Effect.andThen(Effect.logError("Reply draft failed", defect)),
          ),
      ),
      Effect.withSpan("ReplyDrafts.generate"),
    );

  const skip = (id: ReplyLaterId, reason: string) =>
    entries
      .clearDraft(id)
      .pipe(
        Effect.andThen(replyLater.changed),
        Effect.andThen(Effect.logInfo(`Automatic reply draft skipped: ${reason}`)),
      );

  const guarded = (id: ReplyLaterId) =>
    Effect.gen(function* () {
      const guard = guards.get(id);
      guards.delete(id);
      const reason = guard === undefined ? null : yield* guard;
      return yield* reason === null ? generate(id) : skip(id, reason);
    });

  const work = (id: ReplyLaterId) =>
    Ref.set(running, id).pipe(Effect.andThen(guarded(id)), Effect.ensuring(Ref.set(running, null)));

  yield* Effect.forever(Queue.take(queue).pipe(Effect.flatMap(work))).pipe(Effect.forkScoped);

  const unavailable = (error: { readonly message: string }) =>
    new ReplyLaterError({ reason: "unavailable", message: error.message });

  const enqueue = (ids: ReadonlyArray<ReplyLaterId>, provider: AgentProviderKind) =>
    Effect.gen(function* () {
      yield* entries.setDraftPending(ids, provider, now());
      yield* replyLater.changed;
      yield* Queue.offerAll(queue, ids);
    });

  const draft = Effect.fn("ReplyDrafts.draft")(function* (
    id: ReplyLaterId,
    provider: AgentProviderKind,
    options: { readonly unless?: Effect.Effect<string | null> } = {},
  ) {
    if (options.unless === undefined) guards.delete(id);
    const listed = (yield* replyLater.list).find((entry) => entry.id === id);
    if (listed === undefined) {
      return yield* new ReplyLaterError({
        reason: "notFound",
        message: "This conversation is not in Reply later",
      });
    }
    if (listed.draft?.status === "pending") return;
    yield* turns.available(provider).pipe(Effect.mapError(unavailable));
    if (options.unless !== undefined) guards.set(id, options.unless);
    yield* enqueue([id], provider);
  });

  const draftAll = Effect.fn("ReplyDrafts.draftAll")(function* (provider: AgentProviderKind) {
    yield* turns.available(provider).pipe(Effect.mapError(unavailable));
    const ids = (yield* replyLater.list)
      .filter(
        (entry) =>
          entry.snoozedUntil === null &&
          entry.draft?.status !== "pending" &&
          entry.draft?.status !== "ready",
      )
      .map((entry) => entry.id);
    if (ids.length > 0) yield* enqueue(ids, provider);
    return { queued: ids.length };
  });

  const discard = Effect.fn("ReplyDrafts.discard")(function* (id: ReplyLaterId) {
    const cleared = yield* entries.clearDraft(id);
    if (!cleared) {
      return yield* new ReplyLaterError({
        reason: "notFound",
        message: "This conversation is not in Reply later",
      });
    }
    yield* events.publish({ _tag: "ReplyLaterChanged" });
  });

  const cancelQueued = Effect.fn("ReplyDrafts.cancelQueued")(function* () {
    const cleared = yield* entries.clearPendingDrafts(yield* Ref.get(running));
    if (cleared > 0) yield* replyLater.changed;
  });

  return { draft, draftAll, discard, cancelQueued };
});

export class ReplyDrafts extends Context.Service<ReplyDrafts, Effect.Success<typeof make>>()(
  "kinglet/agents/ReplyDrafts",
) {
  static readonly layer = Layer.effect(ReplyDrafts, make);
}
