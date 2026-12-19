import {
  TriageError,
  ruleCovers,
  type AgentProviderKind,
  type IsoDateTime,
  type MailRuleId,
  type MessageId,
  type MessageTriage,
  type TriageRunResult,
} from "@kinglet/contracts";
import { Context, Effect, Layer, Option, Semaphore } from "effect";
import { MailEvents } from "../mail/MailEvents.ts";
import { MailStore, type RulePick, type StoredTriage } from "../mail/MailStore.ts";
import { MailSync } from "../mail/MailSync.ts";
import { ServerSettingsStore } from "../settings/ServerSettings.ts";
import { AgentProviders } from "./AgentProviders.ts";
import { OneShotTurns } from "./OneShotTurns.ts";
import {
  TRIAGE_BATCH,
  parseTriage,
  triagePrompt,
  triageSystemPrompt,
  type TriageRules,
} from "./triagePrompt.ts";

export interface NewMailEntry {
  readonly id: MessageId;
  readonly label: boolean;
}

export interface NewMailAnswer {
  readonly label: MessageTriage | null;
  readonly ruleId: MailRuleId | null;
}

export type NewMailOutcome =
  | { readonly _tag: "unavailable" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "answered"; readonly answers: ReadonlyMap<MessageId, NewMailAnswer> };

interface Plan {
  readonly entry: NewMailEntry;
  readonly stored: StoredTriage | undefined;
  readonly picked: string | null;
  readonly allowed: ReadonlyArray<MailRuleId>;
  readonly needsLabel: boolean;
  readonly needsRule: boolean;
}

const asks = (plan: Plan) => plan.needsLabel || plan.needsRule;

const storedRule = (plan: Plan) => plan.allowed.find((allowed) => allowed === plan.picked) ?? null;

const knownAnswer = (plan: Plan): NewMailAnswer => ({
  label: plan.entry.label ? (plan.stored ?? null) : null,
  ruleId: storedRule(plan),
});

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

  const rulesOnNewMail = settings.get.pipe(
    Effect.map(({ assistant }) =>
      assistant.autoTriage ? assistant.rules.filter((rule) => rule.onNewMail) : [],
    ),
  );

  const plan = Effect.fn("MailTriage.plan")(function* (entries: ReadonlyArray<NewMailEntry>) {
    const ids = entries.map((entry) => entry.id);
    const stored = yield* store.triageAmong(ids);
    const picks = yield* store.rulePicksAmong(ids);
    const accounts = new Map(
      (yield* store.getMessages(ids)).map(
        (message) => [message.summary.id, message.summary.accountId] as const,
      ),
    );
    const rules = yield* rulesOnNewMail;
    return entries.flatMap((entry): ReadonlyArray<Plan> => {
      const accountId = accounts.get(entry.id);
      if (accountId === undefined) return [];
      const own = stored.get(entry.id);
      const picked = own?.ruleId ?? picks.get(entry.id) ?? null;
      const allowed = rules.filter((rule) => ruleCovers(rule, accountId)).map((rule) => rule.id);
      return [
        {
          entry,
          stored: own,
          picked,
          allowed,
          needsLabel: entry.label && own === undefined,
          needsRule: allowed.length > 0 && picked === null,
        },
      ];
    });
  });

  const answered = (
    plans: ReadonlyArray<Plan>,
    answerOf: (plan: Plan) => NewMailAnswer = knownAnswer,
  ): NewMailOutcome => ({
    _tag: "answered",
    answers: new Map(plans.map((entry) => [entry.entry.id, answerOf(entry)] as const)),
  });

  const askLocked = Effect.fn("MailTriage.ask")(function* (
    entries: ReadonlyArray<NewMailEntry>,
    preferred: AgentProviderKind | null,
  ) {
    const plans = yield* plan(entries);
    const asking = plans.filter(asks);
    if (asking.length === 0) return answered(plans);
    const provider = preferred ?? Option.getOrNull(yield* firstAvailable);
    if (provider === null) return { _tag: "unavailable" } satisfies NewMailOutcome;
    const summaries = yield* summariesWithText(asking.map((entry) => entry.entry.id));
    const withRules = asking.filter((entry) => entry.needsRule);
    const rules: TriageRules = {
      rules: (yield* rulesOnNewMail).filter((rule) =>
        withRules.some((entry) => entry.allowed.includes(rule.id)),
      ),
      allowed: new Map(withRules.map((entry) => [entry.entry.id, entry.allowed] as const)),
    };
    const outcome = yield* turns
      .run(provider, { text: triagePrompt(summaries, rules), systemPrompt: triageSystemPrompt })
      .pipe(
        Effect.map(Option.some),
        Effect.catchIf(
          (error) => error.reason === "failed",
          (error) =>
            Effect.logWarning("Triage turn failed", error.message).pipe(Effect.as(Option.none())),
        ),
        Effect.result,
      );
    if (outcome._tag === "Failure") return { _tag: "unavailable" } satisfies NewMailOutcome;
    if (Option.isNone(outcome.success)) return { _tag: "failed" } satisfies NewMailOutcome;
    const parsed = new Map(
      parseTriage(
        outcome.success.value.text,
        summaries.map((summary) => summary.id),
        rules,
      ).map((entry) => [entry.messageId, entry] as const),
    );
    const error = outcome.success.value.error;
    if (parsed.size === 0 && error !== null) {
      yield* Effect.logWarning("Triage turn failed", error);
      return { _tag: "failed" } satisfies NewMailOutcome;
    }
    const triagedAt = new Date().toISOString() as IsoDateTime;
    const labels = new Map<MessageId, StoredTriage>();
    const labelRules: Array<RulePick> = [];
    const picks: Array<RulePick> = [];
    for (const entry of asking) {
      const answer = parsed.get(entry.entry.id);
      if (answer === undefined) continue;
      const ruleId = entry.needsRule ? (answer.ruleId ?? "") : null;
      if (entry.needsLabel) {
        labels.set(entry.entry.id, {
          messageId: answer.messageId,
          category: answer.category,
          reason: answer.reason,
          provider,
          triagedAt,
          ruleId,
        });
      } else if (ruleId !== null) {
        (entry.stored === undefined ? picks : labelRules).push({
          messageId: entry.entry.id,
          ruleId,
        });
      }
    }
    if (labels.size > 0 || labelRules.length > 0 || picks.length > 0)
      yield* store.saveTriageAnswers({ labels: [...labels.values()], rules: labelRules, picks });
    if (labels.size > 0) yield* events.publish({ _tag: "TriageChanged" });
    return answered(plans, (entry) => {
      if (!asks(entry)) return knownAnswer(entry);
      const answer = parsed.get(entry.entry.id);
      return {
        label: entry.entry.label ? (entry.stored ?? labels.get(entry.entry.id) ?? null) : null,
        ruleId: entry.needsRule ? (answer?.ruleId ?? null) : storedRule(entry),
      };
    });
  });

  const ask = (entries: ReadonlyArray<NewMailEntry>, provider: AgentProviderKind | null) =>
    Effect.gen(function* () {
      const plans = yield* plan(entries);
      if (!plans.some(asks)) return answered(plans);
      return yield* semaphore.withPermits(1)(askLocked(entries, provider));
    });

  const labelsFor = (ids: ReadonlyArray<MessageId>) =>
    Effect.gen(function* () {
      const outcome = yield* ask(
        ids.map((id) => ({ id, label: true })),
        null,
      );
      if (outcome._tag !== "answered") return yield* store.triageAmong(ids);
      const labels = new Map<MessageId, MessageTriage>();
      for (const [id, answer] of outcome.answers) {
        if (answer.label !== null) labels.set(id, answer.label);
      }
      return labels;
    });

  const newMail = (provider: AgentProviderKind, entries: ReadonlyArray<NewMailEntry>) =>
    ask(entries, provider);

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
    newMail,
    firstAvailable,
    run: (provider: AgentProviderKind) => semaphore.withPermits(1)(runOnce(provider)),
  };
});

export class MailTriage extends Context.Service<MailTriage, Effect.Success<typeof make>>()(
  "kinglet/agents/MailTriage",
) {
  static readonly layer = Layer.effect(MailTriage, make);
}
