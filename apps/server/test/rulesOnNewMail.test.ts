import { NodeHttpServer } from "@effect/platform-node";
import { it } from "@effect/vitest";
import type {
  AppNotification,
  AssistantThread,
  IsoDateTime,
  MailRule,
  MailRuleId,
  MessageId,
  ThreadDetail,
  UsageWindow,
} from "@kinglet/contracts";
import { Deferred, Effect, Layer, type Scope, Stream } from "effect";
import { HttpRouter } from "effect/http";
import { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { AgentMcp } from "../src/agents/AgentMcp.ts";
import {
  AgentProviderError,
  type RuntimeEvent,
  type TurnInput,
} from "../src/agents/AgentProvider.ts";
import {
  OUT_OF_NEW_MAIL_RUN_REFUSAL,
  OUT_OF_RUN_SENDER_REFUSAL,
} from "../src/agents/mcp/MailTools.ts";
import { McpRoute } from "../src/agents/mcp/McpRoute.ts";
import { ShutdownSignal } from "../src/config/ShutdownSignal.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import { FakeAgent } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import {
  eventually,
  inboxScope,
  input,
  makeClient,
  withFreshTriageStart,
  type Client,
} from "./support/mailClient.ts";
import { call, connect } from "./support/mcpClient.ts";
import { buildTestApp, makeTempHome, type TestAppOptions } from "./support/testApp.ts";

const jane = { name: "Jane Doe", address: "jane@example.com" };
const news = { name: "Weekly News", address: "news@example.org" };
const privacy = { name: "Example Privacy Team", address: "privacy@example.com" };
const prizes = { name: "Prize Desk", address: "prizes@example.net" };
const bank = { name: "Example Bank", address: "statements@example.com" };

const deletion: MailRule = {
  id: "rule-deletion" as MailRuleId,
  name: "Account deletion replies",
  prompt: "When a company confirms it deleted my account, archive the confirmation.",
  accountIds: [],
  level: "triage",
  onNewMail: true,
};

const newsletters: MailRule = {
  id: "rule-newsletters" as MailRuleId,
  name: "Newsletters",
  prompt: "Move newsletters to Trash.",
  accountIds: [],
  level: "cleanup",
  onNewMail: true,
};

interface Answer {
  readonly category?: string;
  readonly rule?: string;
}

type Step = "complete" | "fail";

const SINCE = "2026-01-01T00:00:00.000Z" as IsoDateTime;

const RUN_MARK = "run of one of the user's mail rules";

const isTriage = (turn: TurnInput) => turn.text.includes("<emails>");
const isRun = (turn: TurnInput) => turn.systemPrompt.includes(RUN_MARK);

const emailsOf = (turn: TurnInput | undefined) =>
  turn === undefined
    ? []
    : (JSON.parse(
        turn.text.slice(turn.text.indexOf("<emails>") + 8, turn.text.indexOf("</emails>")),
      ) as ReadonlyArray<{
        readonly id: string;
        readonly subject: string;
        readonly rules?: ReadonlyArray<string>;
      }>);

const subjectsOf = (turn: TurnInput | undefined) => emailsOf(turn).map((email) => email.subject);

const runIdsOf = (turn: TurnInput | undefined) =>
  turn === undefined ? [] : [...turn.text.matchAll(/messageId (\S+):/g)].map((match) => match[1]);

const window = (usedPercent: number): UsageWindow => ({
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent,
  resetsAt: null as IsoDateTime | null,
  windowDurationMins: null,
});

const probe = (usedPercent: number) =>
  Effect.succeed({ plan: "max", windows: [window(usedPercent)], unavailable: null });

interface RuleAgent {
  answers: Record<string, Answer>;
  gated: boolean;
  outcome: () => Step;
  beforeRun: (turn: TurnInput) => ReadonlyArray<RuntimeEvent>;
  readonly agent: FakeAgent;
  readonly finish: (run: number, step?: Step) => Effect.Effect<void>;
  readonly triageTurns: () => ReadonlyArray<TurnInput>;
  readonly runTurns: () => ReadonlyArray<TurnInput>;
  readonly draftTurns: () => ReadonlyArray<TurnInput>;
}

const replyWith = (n: number, text: string) =>
  Stream.fromIterable<RuntimeEvent>([
    { _tag: "SessionStarted", sessionId: `s${n}` },
    { _tag: "MessageCompleted", messageId: `m${n}`, text },
    { _tag: "TurnCompleted", usage: null },
  ]);

const ruleAgent = (answers: Record<string, Answer>): RuleAgent => {
  const gates = new Map<number, Deferred.Deferred<Step>>();
  let runs = 0;
  const gate = (run: number) =>
    Effect.gen(function* () {
      const existing = gates.get(run);
      if (existing !== undefined) return existing;
      const created = yield* Deferred.make<Step>();
      gates.set(run, created);
      return created;
    });
  const triage = (turn: TurnInput, n: number) =>
    replyWith(
      n,
      JSON.stringify(
        emailsOf(turn).map((email) => {
          const picked = state.answers[email.subject] ?? {};
          return {
            id: email.id,
            category: picked.category ?? "read",
            reason: "Because",
            ...(picked.rule === undefined ? {} : { rule: picked.rule }),
          };
        }),
      ),
    );
  const runTurn = (turn: TurnInput, run: number) => {
    const steps = state.gated
      ? Stream.fromEffect(Effect.flatMap(gate(run), (deferred) => Deferred.await(deferred)))
      : Stream.succeed(state.outcome());
    return Stream.concat(
      Stream.fromIterable<RuntimeEvent>([
        { _tag: "SessionStarted", sessionId: `run${run}` },
        ...state.beforeRun(turn),
      ]),
      steps.pipe(
        Stream.flatMap((step) =>
          step === "fail"
            ? Stream.fail(new AgentProviderError({ reason: "protocol", message: "Agent crashed" }))
            : Stream.fromIterable<RuntimeEvent>([
                { _tag: "MessageCompleted", messageId: `r${run}`, text: `Report ${run}` },
                {
                  _tag: "TurnCompleted",
                  usage: { inputTokens: 10, outputTokens: 5, costUsd: null, cumulative: false },
                },
              ]),
        ),
      ),
    );
  };
  const agent = new FakeAgent("claude", (turn, n) => {
    if (isTriage(turn)) return triage(turn, n);
    if (isRun(turn)) return runTurn(turn, ++runs);
    return replyWith(n, "Friday works for me.");
  });
  const state: RuleAgent = {
    answers,
    gated: false,
    outcome: () => "complete",
    beforeRun: () => [],
    agent,
    finish: (run, step = "complete") =>
      Effect.gen(function* () {
        yield* Deferred.succeed(yield* gate(run), step);
      }),
    triageTurns: () => agent.turns.filter(isTriage),
    runTurns: () => agent.turns.filter(isRun),
    draftTurns: () => agent.turns.filter((turn) => !isTriage(turn) && !isRun(turn)),
  };
  return state;
};

interface Harness {
  readonly client: Client;
  readonly fake: FakeMailServer;
  readonly arrive: (
    mail: ReadonlyArray<readonly [string, Parameters<FakeMailServer["deliver"]>[2]]>,
  ) => Effect.Effect<void>;
  readonly idOf: (subject: string) => Effect.Effect<MessageId, never, MailStore>;
  readonly ruleThread: (rule: MailRule) => Effect.Effect<AssistantThread>;
  readonly detail: (thread: AssistantThread) => Effect.Effect<ThreadDetail>;
  readonly runTurn: (count: number) => Effect.Effect<TurnInput>;
  readonly labelOf: (subject: string) => Effect.Effect<string | undefined, never, MailStore>;
  readonly saveRules: (rules: ReadonlyArray<MailRule>) => Effect.Effect<void>;
  readonly storedRuleOf: (id: MessageId) => Effect.Effect<string | null | undefined>;
}

const settle = Effect.sleep("200 millis");

const withRulesOnNewMail = <A, E>(
  rules: RuleAgent,
  body: (harness: Harness) => Effect.Effect<A, E, Scope.Scope | MailStore | SqlClient.SqlClient>,
  options: {
    readonly fake?: FakeMailServer;
    readonly home?: string;
    readonly setup?: boolean;
    readonly app?: Pick<TestAppOptions, "automationRecheck" | "shutdownSignal">;
  } = {},
) => {
  const fake = options.fake ?? new FakeMailServer();
  if (options.fake === undefined) fake.deliver("INBOX", "Already there", { from: jane });
  const app = buildTestApp(
    {
      fake,
      agents: [rules.agent.adapter],
      ...(options.home === undefined ? {} : { home: options.home }),
      ...options.app,
    },
    AgentMcp.layer,
  );
  const server = HttpRouter.serve(McpRoute).pipe(
    Layer.provideMerge(app),
    Layer.provideMerge(NodeHttpServer.layerTest),
  );
  return Effect.gen(function* () {
    const client = yield* makeClient;
    if (options.setup !== false) yield* client["accounts.addImap"](input);
    const scope = yield* inboxScope(client);
    yield* eventually(
      client["messages.list"]({ scope, limit: 50 }).pipe(
        Effect.map((result) => (result.messages.length > 0 ? true : undefined)),
      ),
    );
    const store = yield* MailStore;
    const inboxId = scope._tag === "mailbox" ? scope.mailboxId : undefined;
    const idOf = (subject: string) =>
      eventually(
        Effect.gen(function* () {
          if (inboxId === undefined) return undefined;
          const all = yield* store.inboxMessagesAbove(inboxId, 0);
          return all.find((message) => message.summary.subject === subject)?.summary.id;
        }),
      );
    const arrive: Harness["arrive"] = (mail) =>
      Effect.gen(function* () {
        for (const [subject, deliver] of mail)
          fake.deliver("INBOX", subject, { date: new Date(), ...deliver });
        fake.signal();
        for (const [subject] of mail) yield* idOf(subject);
      });
    const ruleThread = (rule: MailRule) =>
      eventually(
        client["threads.list"]().pipe(
          Effect.map((threads) => threads.find((thread) => thread.ruleId === rule.id)),
        ),
      );
    const detail = (thread: AssistantThread) =>
      client["threads.get"]({ threadId: thread.id }).pipe(Effect.orDie);
    const runTurn = (count: number) =>
      eventually(
        Effect.sync(() =>
          rules.runTurns().length >= count ? rules.runTurns()[count - 1] : undefined,
        ),
      );
    const labelOf = (subject: string) =>
      Effect.gen(function* () {
        const id = yield* idOf(subject);
        return (yield* store.triageAmong([id])).get(id)?.category;
      });
    const saveRules = (list: ReadonlyArray<MailRule>) =>
      Effect.gen(function* () {
        const wasOn = (yield* client["settings.get"]()).assistant.autoTriage;
        const save = client["settings.update"]({
          patch: { assistant: { autoTriage: true, rules: list } },
        });
        yield* wasOn
          ? save
          : withFreshTriageStart(save).pipe(Effect.provideService(MailStore, store));
      }).pipe(Effect.orDie);
    const storedRuleOf = (id: MessageId) =>
      store.triageAmong([id]).pipe(Effect.map((stored) => stored.get(id)?.ruleId));
    return yield* body({
      storedRuleOf,
      client,
      fake,
      arrive,
      idOf,
      ruleThread,
      detail,
      runTurn,
      labelOf,
      saveRules,
    });
  }).pipe(Effect.scoped, Effect.provide(server));
};

const waitingRuns = (harness: Harness, rule: MailRule, queued: number) =>
  eventually(
    harness
      .ruleThread(rule)
      .pipe(Effect.map((thread) => (thread.queued.length === queued ? true : undefined))),
  );

const idleWithQueue = (harness: Harness, rule: MailRule, queued: number) =>
  Effect.gen(function* () {
    const thread = yield* harness.ruleThread(rule);
    return yield* eventually(
      harness
        .detail(thread)
        .pipe(
          Effect.map((detail) =>
            detail.thread.status._tag === "idle" && detail.thread.queued.length === queued
              ? detail
              : undefined,
          ),
        ),
    );
  });

describe("rules on new mail", () => {
  it.live("runs the rule the triage turn picked on that message only", () => {
    const rules = ruleAgent({
      "Your account has been deleted": { category: "updates", rule: deletion.id },
      "Lunch on Friday?": { category: "reply" },
    });
    rules.gated = true;
    return withRulesOnNewMail(rules, (harness) =>
      Effect.gen(function* () {
        yield* harness.saveRules([deletion, newsletters]);
        yield* harness.arrive([
          ["Your account has been deleted", { from: privacy }],
          ["Lunch on Friday?", { from: jane }],
        ]);
        const run = yield* harness.runTurn(1);
        const deleted = yield* harness.idOf("Your account has been deleted");
        const lunch = yield* harness.idOf("Lunch on Friday?");

        expect(rules.triageTurns()).toHaveLength(1);
        const [triage] = rules.triageTurns();
        expect(triage?.text).toContain("<rules>");
        expect(triage?.text).toContain("Account deletion replies");
        expect(emailsOf(triage).map((email) => email.rules)).toEqual([
          [deletion.id, newsletters.id],
          [deletion.id, newsletters.id],
        ]);
        expect(runIdsOf(run)).toEqual([deleted]);
        expect(run.text).toContain('Run the rule "Account deletion replies"');
        expect(run.text).not.toContain("Lunch on Friday?");
        expect(run.systemPrompt).toContain("which just");
        expect(run.resumeSessionId).toBeNull();

        expect(yield* harness.labelOf("Your account has been deleted")).toBe("updates");
        expect(yield* harness.labelOf("Lunch on Friday?")).toBe("reply");
        expect(yield* harness.storedRuleOf(deleted)).toBe(deletion.id);
        expect(yield* harness.storedRuleOf(lunch)).toBe("");

        const thread = yield* harness.ruleThread(deletion);
        const [message] = (yield* harness.detail(thread)).items;
        expect(message?._tag === "UserMessage" && message.text).toBe(
          'Run on new mail "Your account has been deleted"',
        );
        expect(message?._tag === "UserMessage" && message.run).toEqual({
          ruleId: deletion.id,
          scope: { messageIds: [deleted] },
        });

        if (run.mcp === null) return yield* Effect.die("no MCP endpoint");
        const mcp = yield* connect(run.mcp).pipe(Effect.orDie);
        const refused = yield* call(mcp, "move_messages", {
          messageIds: [lunch],
          destination: "archive",
        }).pipe(Effect.orDie);
        expect(refused.text).toContain(OUT_OF_NEW_MAIL_RUN_REFUSAL);
        const sender = yield* call(mcp, "set_sender_destination", {
          address: jane.address,
          destination: "feed",
        }).pipe(Effect.orDie);
        expect(sender.text).toContain(OUT_OF_RUN_SENDER_REFUSAL);
        const own = yield* call(mcp, "set_sender_destination", {
          address: privacy.address,
          destination: "paperTrail",
        }).pipe(Effect.orDie);
        expect(own.isError).toBe(false);
        const archived = yield* call(mcp, "move_messages", {
          messageIds: [deleted],
          destination: "archive",
        }).pipe(Effect.orDie);
        expect(archived.isError).toBe(false);
        yield* rules.finish(1);
        yield* settle;
        expect(rules.runTurns()).toHaveLength(1);
      }),
    );
  });

  it.live("counts an answer that names an unknown rule as no rule", () => {
    const rules = ruleAgent({ "Your account has been deleted": { rule: "rule-unknown" } });
    return withRulesOnNewMail(rules, (harness) =>
      Effect.gen(function* () {
        yield* harness.saveRules([deletion]);
        yield* harness.arrive([["Your account has been deleted", { from: privacy }]]);
        const id = yield* harness.idOf("Your account has been deleted");
        yield* eventually(harness.storedRuleOf(id).pipe(Effect.map((rule) => rule ?? undefined)));
        yield* settle;
        expect(yield* harness.storedRuleOf(id)).toBe("");
        expect(yield* harness.labelOf("Your account has been deleted")).toBe("read");
        expect(rules.runTurns()).toHaveLength(0);
        expect(yield* harness.client["threads.list"]()).toEqual([]);
      }),
    );
  });

  it.live("includes The Feed and first-time senders but not denied senders", () => {
    const rules = ruleAgent({
      "This week in news": { category: "promotions", rule: newsletters.id },
      "Your account has been deleted": { category: "updates", rule: deletion.id },
      "You won a prize": { category: "promotions", rule: newsletters.id },
    });
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Already there", { from: jane });
    fake.deliver("INBOX", "Last week in news", { from: news });
    fake.deliver("INBOX", "An earlier prize", { from: prizes });
    return withRulesOnNewMail(
      rules,
      (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
          yield* eventually(
            client["screener.summary"]().pipe(
              Effect.map((summary) => (summary.grandfathered > 0 ? true : undefined)),
            ),
          );
          yield* client["senders.setDestination"]({
            addresses: [news.address],
            destination: "feed",
          });
          yield* client["screener.decide"]({ addresses: [prizes.address], decision: "denied" });
          yield* harness.saveRules([deletion, newsletters]);
          yield* harness.arrive([
            ["This week in news", { from: news }],
            ["Your account has been deleted", { from: privacy }],
            ["You won a prize", { from: prizes }],
          ]);
          yield* harness.runTurn(2);
          yield* settle;

          expect(rules.triageTurns().map(subjectsOf)).toEqual([
            ["This week in news", "Your account has been deleted"],
          ]);
          const newsId = yield* harness.idOf("This week in news");
          const deletedId = yield* harness.idOf("Your account has been deleted");
          expect(rules.runTurns().map(runIdsOf).toSorted()).toEqual(
            [[newsId], [deletedId]].toSorted(),
          );
          expect(yield* harness.labelOf("This week in news")).toBeUndefined();
          expect(yield* harness.labelOf("Your account has been deleted")).toBeUndefined();
          const pending = yield* client["screener.senders"]({ decision: "pending" });
          expect(pending.map((sender) => sender.address)).toContain(privacy.address);
        }),
      { fake },
    );
  });

  it.live("asks only for the rule of mail that already has a label and keeps the label", () => {
    const rules = ruleAgent({
      "Your account has been deleted": { category: "action", rule: deletion.id },
    });
    rules.agent.usageProbe = probe(92);
    return withRulesOnNewMail(
      rules,
      (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          yield* client["usage.refresh"]();
          yield* harness.saveRules([deletion]);
          rules.answers = { "Your account has been deleted": { category: "updates" } };
          yield* harness.arrive([["Your account has been deleted", { from: privacy }]]);
          yield* settle;
          expect(rules.agent.turns).toHaveLength(0);
          yield* client["triage.run"]({ provider: "claude" });
          const id = yield* harness.idOf("Your account has been deleted");
          expect(yield* harness.labelOf("Your account has been deleted")).toBe("updates");
          expect(yield* harness.storedRuleOf(id)).toBeNull();

          rules.answers = {
            "Your account has been deleted": { category: "action", rule: deletion.id },
          };
          rules.agent.usageProbe = probe(40);
          yield* client["usage.refresh"]();
          const run = yield* harness.runTurn(1);
          expect(runIdsOf(run)).toEqual([id]);
          expect(rules.triageTurns()).toHaveLength(2);
          expect(rules.triageTurns()[1]?.text).toContain("<rules>");
          expect(yield* harness.labelOf("Your account has been deleted")).toBe("updates");
          expect(yield* harness.storedRuleOf(id)).toBe(deletion.id);
        }),
      { app: { automationRecheck: "100 millis" } },
    );
  });

  it.live("spends one triage turn under the smart policy and runs the rule", () => {
    const rules = ruleAgent({
      "Your account has been deleted": { category: "updates", rule: deletion.id },
    });
    return withRulesOnNewMail(rules, (harness) =>
      Effect.gen(function* () {
        yield* harness.client["settings.update"]({
          patch: { notifications: { newMail: "smart" } },
        });
        yield* harness.saveRules([deletion]);
        yield* harness.arrive([["Your account has been deleted", { from: privacy }]]);
        const run = yield* harness.runTurn(1);
        yield* settle;
        expect(rules.triageTurns()).toHaveLength(1);
        expect(runIdsOf(run)).toEqual([yield* harness.idOf("Your account has been deleted")]);
      }),
    );
  });

  it.live("changes the sender of its message after moving that message", () => {
    const rules = ruleAgent({ "This week in news": { rule: newsletters.id } });
    rules.gated = true;
    return withRulesOnNewMail(rules, (harness) =>
      Effect.gen(function* () {
        yield* harness.saveRules([newsletters]);
        yield* harness.arrive([["This week in news", { from: news }]]);
        const run = yield* harness.runTurn(1);
        const id = yield* harness.idOf("This week in news");
        if (run.mcp === null) return yield* Effect.die("no MCP endpoint");
        const mcp = yield* connect(run.mcp).pipe(Effect.orDie);
        const moved = yield* call(mcp, "move_messages", {
          messageIds: [id],
          destination: "archive",
        }).pipe(Effect.orDie);
        expect(moved.isError).toBe(false);
        const destination = yield* call(mcp, "set_sender_destination", {
          address: news.address,
          destination: "feed",
        }).pipe(Effect.orDie);
        expect(destination.isError).toBe(false);
        const notifications = yield* call(mcp, "set_sender_notifications", {
          address: news.address,
          notify: "never",
        }).pipe(Effect.orDie);
        expect(notifications.isError).toBe(false);
        const other = yield* call(mcp, "set_sender_destination", {
          address: jane.address,
          destination: "feed",
        }).pipe(Effect.orDie);
        expect(other.text).toContain(OUT_OF_RUN_SENDER_REFUSAL);
        yield* rules.finish(1);
      }),
    );
  });

  it.live("tries the mail of a failed triage turn again at the next check", () => {
    const rules = ruleAgent({
      "Your account has been deleted": { category: "updates", rule: deletion.id },
    });
    const answer = rules.agent.script;
    let triages = 0;
    rules.agent.script = (turn, n) =>
      isTriage(turn) && ++triages === 1
        ? Stream.fail(
            new AgentProviderError({ reason: "protocol", message: "Usage limit reached" }),
          )
        : answer(turn, n);
    return withRulesOnNewMail(
      rules,
      (harness) =>
        Effect.gen(function* () {
          yield* harness.saveRules([deletion]);
          yield* harness.arrive([["Your account has been deleted", { from: privacy }]]);
          const run = yield* harness.runTurn(1);
          const id = yield* harness.idOf("Your account has been deleted");
          expect(rules.triageTurns().map(subjectsOf)).toEqual([
            ["Your account has been deleted"],
            ["Your account has been deleted"],
          ]);
          expect(runIdsOf(run)).toEqual([id]);
          expect(yield* harness.labelOf("Your account has been deleted")).toBe("updates");
          expect(yield* harness.storedRuleOf(id)).toBe(deletion.id);
        }),
      { app: { automationRecheck: "100 millis" } },
    );
  });

  it.live("leaves mail it handled alone when that mail comes back to the Inbox", () => {
    const rules = ruleAgent({ "This week in news": { category: "promotions", rule: deletion.id } });
    rules.gated = true;
    return withRulesOnNewMail(
      rules,
      (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          yield* harness.saveRules([deletion]);
          yield* harness.arrive([["This week in news", { from: news }]]);
          const run = yield* harness.runTurn(1);
          if (run.mcp === null) return yield* Effect.die("no MCP endpoint");
          const mcp = yield* connect(run.mcp).pipe(Effect.orDie);
          const archived = yield* call(mcp, "move_messages", {
            messageIds: [yield* harness.idOf("This week in news")],
            destination: "archive",
          }).pipe(Effect.orDie);
          expect(archived.isError).toBe(false);
          yield* rules.finish(1);
          yield* idleWithQueue(harness, deletion, 0);

          const archive = yield* eventually(
            client["mailboxes.list"]().pipe(
              Effect.map((mailboxes) => mailboxes.find((mailbox) => mailbox.role === "archive")),
            ),
          );
          yield* client["mailboxes.open"]({ mailboxId: archive.id });
          const inArchive = yield* eventually(
            client["messages.list"]({
              scope: { _tag: "mailbox", mailboxId: archive.id },
              limit: 50,
            }).pipe(
              Effect.map(
                (result) =>
                  result.messages.find((message) => message.subject === "This week in news")?.id,
              ),
            ),
          );
          yield* client["messages.move"]({
            messageIds: [inArchive],
            target: { _tag: "role", role: "inbox" },
          });
          harness.fake.signal();
          const back = yield* harness.idOf("This week in news");
          yield* settle;
          yield* settle;

          expect(rules.triageTurns()).toHaveLength(1);
          expect(rules.runTurns()).toHaveLength(1);
          expect(yield* harness.storedRuleOf(back)).toBeUndefined();
        }),
      { app: { automationRecheck: "100 millis" } },
    );
  });

  it.live("starts no turn while automatic triage is off", () => {
    const rules = ruleAgent({ "This week in news": { rule: newsletters.id } });
    return withRulesOnNewMail(rules, (harness) =>
      Effect.gen(function* () {
        yield* harness.client["settings.update"]({
          patch: { assistant: { autoTriage: false, rules: [newsletters] } },
        });
        yield* harness.arrive([["This week in news", { from: news }]]);
        yield* settle;
        expect(rules.agent.turns).toHaveLength(0);
      }),
    );
  });
});

describe("runs on new mail", () => {
  it.live("starts one run per picked rule and drafts only for mail no rule handles", () => {
    const rules = ruleAgent({
      "Your account has been deleted": { category: "reply", rule: deletion.id },
      "This week in news": { category: "promotions", rule: newsletters.id },
      "Lunch on Friday?": { category: "reply" },
    });
    return withRulesOnNewMail(rules, (harness) =>
      Effect.gen(function* () {
        const { client } = harness;
        yield* client["settings.update"]({ patch: { assistant: { autoDraft: true } } });
        yield* harness.saveRules([deletion, newsletters]);
        yield* harness.arrive([
          ["Your account has been deleted", { from: privacy }],
          ["This week in news", { from: news }],
          ["Lunch on Friday?", { from: jane }],
        ]);
        yield* harness.runTurn(2);
        const entry = yield* eventually(
          client["replyLater.list"]().pipe(
            Effect.map((list) => (list[0]?.draft?.status === "ready" ? list : undefined)),
          ),
        );
        yield* settle;
        expect(rules.triageTurns()).toHaveLength(1);
        const deleted = yield* harness.idOf("Your account has been deleted");
        const newsId = yield* harness.idOf("This week in news");
        expect(rules.runTurns().map(runIdsOf).toSorted()).toEqual([[deleted], [newsId]].toSorted());
        expect(rules.draftTurns()).toHaveLength(1);
        expect(entry.map((item) => item.subject)).toEqual(["Lunch on Friday?"]);
        expect(harness.fake.sent).toEqual([]);
      }),
    );
  });

  it.live("holds a run back when the usage guard pauses before it starts", () => {
    const rules = ruleAgent({
      "Your account has been deleted": { rule: deletion.id },
      "This week in news": { rule: newsletters.id },
    });
    rules.gated = true;
    rules.beforeRun = (turn) =>
      turn.text.includes("Account deletion replies")
        ? [{ _tag: "UsageUpdated", windows: [window(92)] }]
        : [];
    return withRulesOnNewMail(
      rules,
      (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          yield* harness.saveRules([deletion, newsletters]);
          const inbox = yield* inboxScope(client);
          if (inbox._tag !== "mailbox") return yield* Effect.die("no inbox");
          yield* client["rules.run"]({
            ruleId: newsletters.id,
            scope: { mailboxIds: [inbox.mailboxId], since: SINCE },
          });
          const folderRun = yield* harness.runTurn(1);
          expect(folderRun.text).toContain("folderId");

          yield* harness.arrive([
            ["Your account has been deleted", { from: privacy }],
            ["This week in news", { from: news }],
          ]);
          const deletionRun = yield* harness.runTurn(2);
          expect(runIdsOf(deletionRun)).toEqual([
            yield* harness.idOf("Your account has been deleted"),
          ]);
          yield* eventually(
            client["usage.get"]().pipe(
              Effect.map((usage) => (usage[0]?.windows[0]?.usedPercent === 92 ? true : undefined)),
            ),
          );
          const waiting = (yield* harness.detail(yield* harness.ruleThread(newsletters))).thread;
          expect(waiting.queued.map((entry) => entry.text)).toEqual([
            'Run on new mail "This week in news"',
          ]);

          yield* rules.finish(1);
          yield* idleWithQueue(harness, newsletters, 1);
          yield* settle;
          expect(rules.runTurns()).toHaveLength(2);

          rules.agent.usageProbe = probe(40);
          yield* client["usage.refresh"]();
          const newsRun = yield* harness.runTurn(3);
          expect(runIdsOf(newsRun)).toEqual([yield* harness.idOf("This week in news")]);
          yield* rules.finish(2);
          yield* rules.finish(3);
        }),
      { app: { automationRecheck: "100 millis" } },
    );
  });
});

describe("runs the user starts while runs on new mail are held", () => {
  it.live("start before the held runs, which keep their place", () => {
    const rules = ruleAgent({ "This week in news": { rule: newsletters.id } });
    rules.gated = true;
    return withRulesOnNewMail(
      rules,
      (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          yield* harness.saveRules([newsletters]);
          const inbox = yield* inboxScope(client);
          if (inbox._tag !== "mailbox") return yield* Effect.die("no inbox");
          const onInbox = {
            ruleId: newsletters.id,
            scope: { mailboxIds: [inbox.mailboxId], since: SINCE },
          };
          yield* client["rules.run"](onInbox);
          yield* harness.runTurn(1);
          yield* harness.arrive([["This week in news", { from: news }]]);
          yield* waitingRuns(harness, newsletters, 1);
          rules.agent.usageProbe = probe(92);
          yield* client["usage.refresh"]();
          yield* client["rules.run"](onInbox);
          yield* waitingRuns(harness, newsletters, 2);

          yield* rules.finish(1);
          const second = yield* harness.runTurn(2);
          expect(second.text).toContain("folderId");
          const thread = (yield* harness.detail(yield* harness.ruleThread(newsletters))).thread;
          expect(thread.queued.map((entry) => entry.text)).toEqual([
            'Run on new mail "This week in news"',
          ]);
          yield* rules.finish(2);
          yield* idleWithQueue(harness, newsletters, 1);
          yield* settle;
          expect(rules.runTurns()).toHaveLength(2);
        }),
      { app: { automationRecheck: "100 millis" } },
    );
  });

  it.live("start once usage allows, also after automatic triage was turned off", () => {
    const rules = ruleAgent({ "This week in news": { rule: newsletters.id } });
    rules.gated = true;
    return withRulesOnNewMail(
      rules,
      (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          yield* harness.saveRules([newsletters]);
          const inbox = yield* inboxScope(client);
          if (inbox._tag !== "mailbox") return yield* Effect.die("no inbox");
          yield* client["rules.run"]({
            ruleId: newsletters.id,
            scope: { mailboxIds: [inbox.mailboxId], since: SINCE },
          });
          yield* harness.runTurn(1);
          yield* harness.arrive([["This week in news", { from: news }]]);
          yield* waitingRuns(harness, newsletters, 1);
          rules.agent.usageProbe = probe(92);
          yield* client["usage.refresh"]();
          yield* rules.finish(1);
          yield* idleWithQueue(harness, newsletters, 1);

          yield* client["settings.update"]({ patch: { assistant: { autoTriage: false } } });
          rules.agent.usageProbe = probe(40);
          yield* client["usage.refresh"]();
          const held = yield* harness.runTurn(2);
          expect(runIdsOf(held)).toEqual([yield* harness.idOf("This week in news")]);
          yield* rules.finish(2);
        }),
      { app: { automationRecheck: "100 millis" } },
    );
  });
});

describe("a run on new mail that was cut off", () => {
  it.live(
    "starts again when its agent stopped because Kinglet is closing",
    () => {
      const home = makeTempHome();
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Already there", { from: jane });
      const rules = ruleAgent({ "News 1": { rule: newsletters.id } });
      rules.gated = true;
      const signal = { received: false };
      const shutdownSignal = Layer.succeed(ShutdownSignal, { received: () => signal.received });
      return Effect.gen(function* () {
        const id = yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              yield* harness.saveRules([newsletters]);
              yield* harness.arrive([["News 1", { from: news }]]);
              yield* harness.runTurn(1);
              signal.received = true;
              yield* rules.finish(1, "fail");
              yield* settle;
              return yield* harness.idOf("News 1");
            }),
          { fake, home, app: { shutdownSignal } },
        );
        yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              const again = yield* harness.runTurn(2);
              expect(runIdsOf(again)).toEqual([id]);
              const thread = yield* harness.ruleThread(newsletters);
              const notices = (yield* harness.detail(thread)).items.flatMap((item) =>
                item._tag === "Notice" ? [item.text] : [],
              );
              expect(notices).toEqual(["Kinglet was closed during this run, so it starts again."]);
              yield* rules.finish(2);
            }),
          { fake, home, setup: false },
        );
      });
    },
    20_000,
  );

  it.live(
    "starts again after a restart on its messages left outside Trash, then the queue",
    () => {
      const home = makeTempHome();
      const fake = new FakeMailServer();
      fake.addFolder("Trash", "trash");
      fake.deliver("INBOX", "Already there", { from: jane });
      const rules = ruleAgent({
        "News 1": { rule: newsletters.id },
        "News 2": { rule: newsletters.id },
        "News 3": { rule: newsletters.id },
        "News 4": { rule: newsletters.id },
      });
      rules.gated = true;
      return Effect.gen(function* () {
        const ids = yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              yield* harness.saveRules([newsletters]);
              yield* harness.arrive([
                ["News 1", { from: news }],
                ["News 2", { from: news }],
                ["News 3", { from: news }],
              ]);
              const first = yield* harness.runTurn(1);
              const ids = yield* Effect.forEach(["News 1", "News 2", "News 3"], harness.idOf);
              expect(runIdsOf(first)).toEqual(ids);
              yield* harness.client["messages.delete"]({ messageIds: ids.slice(0, 1) });
              yield* harness.arrive([["News 4", { from: news }]]);
              yield* eventually(
                Effect.gen(function* () {
                  const thread = yield* harness.ruleThread(newsletters);
                  return thread.queued.length === 1 ? true : undefined;
                }),
              );
              return { kept: ids.slice(1), next: yield* harness.idOf("News 4") };
            }),
          { fake, home },
        );
        yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              const again = yield* harness.runTurn(2);
              expect(runIdsOf(again)).toEqual(ids.kept);
              const thread = yield* harness.ruleThread(newsletters);
              const items = (yield* harness.detail(thread)).items;
              expect(items.map((item) => (item._tag === "Notice" ? item.text : null))).toContain(
                "Kinglet was closed during this run, so it starts again.",
              );
              expect(items.at(-1)).toMatchObject({
                _tag: "UserMessage",
                text: "Run on 2 new messages",
                run: { ruleId: newsletters.id, scope: { messageIds: ids.kept } },
              });
              yield* rules.finish(2);
              const queued = yield* harness.runTurn(3);
              expect(runIdsOf(queued)).toEqual([ids.next]);
              yield* rules.finish(3);
              yield* idleWithQueue(harness, newsletters, 0);
              yield* settle;
              expect(rules.runTurns()).toHaveLength(3);
            }),
          { fake, home, setup: false },
        );
      });
    },
    20_000,
  );

  it.live(
    "does not start again after the user stopped it",
    () => {
      const home = makeTempHome();
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Already there", { from: jane });
      const rules = ruleAgent({ "News 1": { rule: newsletters.id } });
      rules.gated = true;
      return Effect.gen(function* () {
        yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              yield* harness.saveRules([newsletters]);
              yield* harness.arrive([["News 1", { from: news }]]);
              yield* harness.runTurn(1);
              const thread = yield* harness.ruleThread(newsletters);
              yield* harness.client["threads.interrupt"]({ threadId: thread.id });
              yield* idleWithQueue(harness, newsletters, 0);
            }),
          { fake, home },
        );
        yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              yield* settle;
              expect(rules.runTurns()).toHaveLength(1);
              const thread = yield* harness.ruleThread(newsletters);
              const notices = (yield* harness.detail(thread)).items.flatMap((item) =>
                item._tag === "Notice" ? [item.text] : [],
              );
              expect(notices).toEqual(["Stopped"]);
            }),
          { fake, home, setup: false },
        );
      });
    },
    20_000,
  );
});

describe("notifications for runs on new mail", () => {
  it.live("announces a failed run when the next waiting run starts", () => {
    const rules = ruleAgent({
      "News 1": { rule: newsletters.id },
      "News 2": { rule: newsletters.id },
    });
    rules.gated = true;
    return withRulesOnNewMail(rules, (harness) =>
      Effect.gen(function* () {
        const received: Array<AppNotification> = [];
        yield* harness.client["notifications.events"]().pipe(
          Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
          Effect.forkScoped,
        );
        yield* Effect.sleep("100 millis");
        yield* harness.saveRules([newsletters]);
        yield* harness.arrive([["News 1", { from: news }]]);
        yield* harness.runTurn(1);
        yield* harness.arrive([["News 2", { from: news }]]);
        yield* waitingRuns(harness, newsletters, 1);

        yield* rules.finish(1, "fail");
        const next = yield* harness.runTurn(2);
        expect(runIdsOf(next)).toEqual([yield* harness.idOf("News 2")]);
        const failed = yield* eventually(
          Effect.sync(() =>
            received.find((entry) => entry._tag === "ThreadAttention" && entry.reason === "failed"),
          ),
        );
        expect(failed).toMatchObject({
          title: "Newsletters",
          reason: "failed",
          message: "Agent crashed",
        });
        yield* rules.finish(2);
      }),
    );
  });

  it.live(
    "announces a failed run on new mail but not a finished one",
    () => {
      const rules = ruleAgent({
        "This week in news": { rule: newsletters.id },
        "Broken news": { rule: newsletters.id },
      });
      let runs = 0;
      rules.outcome = () => (++runs === 2 ? "fail" : "complete");
      return withRulesOnNewMail(rules, (harness) =>
        Effect.gen(function* () {
          const { client } = harness;
          const received: Array<AppNotification> = [];
          yield* client["notifications.events"]().pipe(
            Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
            Effect.forkScoped,
          );
          yield* Effect.sleep("100 millis");
          yield* harness.saveRules([newsletters]);
          const attention = () =>
            received.flatMap((entry) => (entry._tag === "ThreadAttention" ? [entry] : []));

          yield* harness.arrive([["This week in news", { from: news }]]);
          yield* harness.runTurn(1);
          yield* idleWithQueue(harness, newsletters, 0);
          yield* settle;
          expect(attention()).toEqual([]);

          yield* harness.arrive([["Broken news", { from: news }]]);
          const failed = yield* eventually(Effect.sync(() => attention()[0]));
          expect(failed).toMatchObject({ title: "Newsletters", reason: "failed" });

          const inbox = yield* inboxScope(client);
          if (inbox._tag !== "mailbox") return yield* Effect.die("no inbox");
          yield* client["rules.run"]({
            ruleId: newsletters.id,
            scope: { mailboxIds: [inbox.mailboxId], since: SINCE },
          });
          const finished = yield* eventually(
            Effect.sync(() => attention().find((entry) => entry.reason === "finished")),
          );
          expect(finished.title).toBe("Newsletters");
        }),
      );
    },
    20_000,
  );
});

const holdTriage = (rules: RuleAgent) => {
  const release = Deferred.makeUnsafe<void>();
  const answer = rules.agent.script;
  rules.agent.script = (turn, n) =>
    isTriage(turn) && rules.triageTurns().length === 1
      ? Stream.unwrap(Deferred.await(release).pipe(Effect.as(answer(turn, n))))
      : answer(turn, n);
  return Deferred.succeed(release, undefined);
};

const failQueueWrites = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TEMP TRIGGER fail_queue_writes BEFORE UPDATE OF queue_json ON threads
    BEGIN SELECT RAISE(ABORT, 'Injected failure'); END
  `;
});

const inboxOf = (harness: Harness) =>
  Effect.gen(function* () {
    const store = yield* MailStore;
    const [account] = yield* harness.client["accounts.list"]();
    const inbox = yield* store.findMailboxByRole(account!.id, "inbox");
    if (inbox._tag === "None") return yield* Effect.die("no inbox");
    return inbox.value;
  });

const handledIds = (harness: Harness) =>
  Effect.gen(function* () {
    const store = yield* MailStore;
    const inbox = yield* inboxOf(harness);
    return [...(yield* store.handledInboxIdsAbove(inbox.id, 0))];
  });

describe("the hand-off from triage to rules and drafts", () => {
  it.live(
    "stores the rule picked for Feed, Paper Trail and screened mail and plans again without a turn",
    () => {
      const rules = ruleAgent({
        "This week in news": { rule: newsletters.id },
        "Your statement": {},
        "Your account has been deleted": { rule: deletion.id },
      });
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Already there", { from: jane });
      fake.deliver("INBOX", "Last week in news", { from: news });
      fake.deliver("INBOX", "Last statement", { from: bank });
      return withRulesOnNewMail(
        rules,
        (harness) =>
          Effect.gen(function* () {
            const { client } = harness;
            const store = yield* MailStore;
            const sql = yield* SqlClient.SqlClient;
            yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
            yield* eventually(
              client["screener.summary"]().pipe(
                Effect.map((summary) => (summary.grandfathered > 0 ? true : undefined)),
              ),
            );
            yield* client["senders.setDestination"]({
              addresses: [news.address],
              destination: "feed",
            });
            yield* client["senders.setDestination"]({
              addresses: [bank.address],
              destination: "paperTrail",
            });
            yield* failQueueWrites;
            yield* harness.saveRules([deletion, newsletters]);
            yield* harness.arrive([
              ["This week in news", { from: news }],
              ["Your statement", { from: bank }],
              ["Your account has been deleted", { from: privacy }],
            ]);
            const ids = yield* Effect.forEach(
              ["This week in news", "Your statement", "Your account has been deleted"],
              harness.idOf,
            );
            const picks = yield* eventually(
              store
                .rulePicksAmong(ids)
                .pipe(Effect.map((found) => (found.size === 3 ? found : undefined))),
            );
            expect(ids.map((id) => picks.get(id))).toEqual([newsletters.id, "", deletion.id]);
            expect(emailsOf(rules.triageTurns()[0]).map((email) => email.subject)).toEqual([
              "This week in news",
              "Your statement",
              "Your account has been deleted",
            ]);
            yield* Effect.sleep("500 millis");
            expect(rules.triageTurns()).toHaveLength(1);
            expect(rules.runTurns()).toHaveLength(0);
            expect(yield* client["threads.list"]()).toEqual([]);
            for (const subject of ["This week in news", "Your statement"])
              expect(yield* harness.labelOf(subject)).toBeUndefined();

            yield* sql`DROP TRIGGER fail_queue_writes`;
            yield* harness.runTurn(2);
            yield* settle;
            expect(rules.triageTurns()).toHaveLength(1);
            expect(rules.runTurns().map(runIdsOf).toSorted()).toEqual(
              [[ids[0]], [ids[2]]].toSorted(),
            );
          }),
        { fake, app: { automationRecheck: "100 millis" } },
      );
    },
    20_000,
  );

  it.live(
    "commits the cursor, the handled mail, the runs and the drafts together or not at all",
    () => {
      const rules = ruleAgent({
        "This week in news": { rule: newsletters.id },
        "Lunch on Friday?": { category: "reply" },
      });
      return withRulesOnNewMail(
        rules,
        (harness) =>
          Effect.gen(function* () {
            const { client } = harness;
            const sql = yield* SqlClient.SqlClient;
            yield* client["settings.update"]({ patch: { assistant: { autoDraft: true } } });
            yield* client["senders.setDestination"]({
              addresses: [news.address],
              destination: "feed",
            });
            yield* harness.saveRules([newsletters]);
            const before = (yield* inboxOf(harness)).automationUid;
            yield* sql`
              CREATE TEMP TRIGGER fail_drafts BEFORE UPDATE OF draft_status ON reply_later
              WHEN NEW.draft_status = 'pending'
              BEGIN SELECT RAISE(ABORT, 'Injected failure'); END
            `;
            yield* harness.arrive([
              ["This week in news", { from: news }],
              ["Lunch on Friday?", { from: jane }],
            ]);
            yield* eventually(
              Effect.sync(() => (rules.triageTurns().length === 1 ? true : undefined)),
            );
            yield* Effect.sleep("400 millis");
            expect((yield* inboxOf(harness)).automationUid).toBe(before);
            expect(yield* handledIds(harness)).toEqual([]);
            expect(yield* client["threads.list"]()).toEqual([]);
            expect(yield* client["replyLater.list"]()).toEqual([]);
            expect(rules.runTurns()).toHaveLength(0);
            expect(rules.draftTurns()).toHaveLength(0);

            yield* sql`DROP TRIGGER fail_drafts`;
            const run = yield* harness.runTurn(1);
            const newsId = yield* harness.idOf("This week in news");
            const lunchId = yield* harness.idOf("Lunch on Friday?");
            expect(runIdsOf(run)).toEqual([newsId]);
            const drafted = yield* eventually(
              client["replyLater.list"]().pipe(
                Effect.map((list) => (list[0]?.draft?.status === "ready" ? list : undefined)),
              ),
            );
            expect(drafted.map((entry) => entry.subject)).toEqual(["Lunch on Friday?"]);
            expect((yield* handledIds(harness)).toSorted()).toEqual([newsId, lunchId].toSorted());
            expect((yield* inboxOf(harness)).automationUid).toBeGreaterThan(before ?? 0);
            expect(rules.triageTurns()).toHaveLength(1);
          }),
        { app: { automationRecheck: "100 millis" } },
      );
    },
    20_000,
  );

  it.live(
    "commits nothing when the cursor moved during the turn and plans again without one",
    () => {
      const rules = ruleAgent({
        "News 1": { rule: newsletters.id },
        "News 2": { rule: newsletters.id },
      });
      const release = holdTriage(rules);
      return withRulesOnNewMail(rules, (harness) =>
        Effect.gen(function* () {
          const store = yield* MailStore;
          yield* harness.saveRules([newsletters]);
          yield* harness.arrive([
            ["News 1", { from: news }],
            ["News 2", { from: news }],
          ]);
          yield* eventually(
            Effect.sync(() => (rules.triageTurns().length === 1 ? true : undefined)),
          );
          const inbox = yield* inboxOf(harness);
          const first = (yield* store.inboxMessagesAbove(inbox.id, 0)).find(
            (message) => message.summary.subject === "News 1",
          );
          const moved = yield* store.setAutomationUid(inbox.id, first!.uid, {
            uid: inbox.automationUid!,
            uidValidity: inbox.uidValidity,
          });
          expect(moved).toBe(true);
          yield* release;

          const run = yield* harness.runTurn(1);
          const second = yield* harness.idOf("News 2");
          expect(runIdsOf(run)).toEqual([second]);
          yield* settle;
          expect(rules.triageTurns()).toHaveLength(1);
          expect(rules.runTurns()).toHaveLength(1);
          expect(yield* handledIds(harness)).toEqual([second]);
        }),
      );
    },
  );

  it.live(
    "counts mail as handled without a run when its rule was deleted before the commit",
    () => {
      const rules = ruleAgent({ "This week in news": { rule: newsletters.id } });
      const release = holdTriage(rules);
      return withRulesOnNewMail(
        rules,
        (harness) =>
          Effect.gen(function* () {
            yield* harness.saveRules([newsletters]);
            yield* harness.arrive([["This week in news", { from: news }]]);
            yield* eventually(
              Effect.sync(() => (rules.triageTurns().length === 1 ? true : undefined)),
            );
            yield* harness.saveRules([]);
            yield* release;
            const id = yield* harness.idOf("This week in news");
            const store = yield* MailStore;
            const inbox = yield* inboxOf(harness);
            yield* eventually(
              store
                .handledInboxIdsAbove(inbox.id, 0)
                .pipe(Effect.map((ids) => (ids.has(id) ? true : undefined))),
            );
            yield* harness.saveRules([newsletters]);
            yield* Effect.sleep("400 millis");
            expect(rules.triageTurns()).toHaveLength(1);
            expect(rules.runTurns()).toHaveLength(0);
            expect(yield* harness.client["threads.list"]()).toEqual([]);
          }),
        { app: { automationRecheck: "100 millis" } },
      );
    },
  );

  it.live(
    "runs the rule once and asks no new turn after a crash before the commit",
    () => {
      const home = makeTempHome();
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Already there", { from: jane });
      const rules = ruleAgent({ "This week in news": { rule: newsletters.id } });
      return Effect.gen(function* () {
        const id = yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              yield* harness.client["senders.setDestination"]({
                addresses: [news.address],
                destination: "feed",
              });
              yield* failQueueWrites;
              yield* harness.saveRules([newsletters]);
              yield* harness.arrive([["This week in news", { from: news }]]);
              yield* eventually(
                Effect.sync(() => (rules.triageTurns().length === 1 ? true : undefined)),
              );
              yield* settle;
              expect(rules.runTurns()).toHaveLength(0);
              expect(yield* handledIds(harness)).toEqual([]);
              return yield* harness.idOf("This week in news");
            }),
          { fake, home },
        );
        yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              const run = yield* harness.runTurn(1);
              expect(runIdsOf(run)).toEqual([id]);
              yield* idleWithQueue(harness, newsletters, 0);
              yield* settle;
              expect(rules.triageTurns()).toHaveLength(1);
              expect(rules.runTurns()).toHaveLength(1);
            }),
          { fake, home, setup: false },
        );
      });
    },
    20_000,
  );

  it.live(
    "starts the committed run once and writes the drafts after a crash after the commit",
    () => {
      const home = makeTempHome();
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Already there", { from: jane, messageId: "<there@example.com>" });
      const rules = ruleAgent({
        "This week in news": { rule: newsletters.id },
        "Lunch on Friday?": { category: "reply" },
      });
      const answer = rules.agent.script;
      rules.agent.script = (turn, n) => {
        if (isTriage(turn)) {
          const answered = answer(turn, n);
          rules.agent.authenticated = false;
          return answered;
        }
        return isRun(turn) ? answer(turn, n) : Stream.never;
      };
      return Effect.gen(function* () {
        const jobId = yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              const { client } = harness;
              yield* client["settings.update"]({ patch: { assistant: { autoDraft: true } } });
              yield* client["senders.setDestination"]({
                addresses: [news.address],
                destination: "feed",
              });
              yield* harness.saveRules([newsletters]);
              const there = yield* harness.idOf("Already there");
              const [entry] = (yield* client["replyLater.add"]({ messageIds: [there] })).ids;
              yield* client["replyLater.draft"]({ id: entry!, provider: "claude" });
              yield* eventually(
                Effect.sync(() => (rules.draftTurns().length === 1 ? true : undefined)),
              );
              yield* harness.arrive([
                ["This week in news", { from: news }],
                ["Lunch on Friday?", { from: jane }],
              ]);
              const thread = yield* eventually(
                harness
                  .ruleThread(newsletters)
                  .pipe(Effect.map((found) => (found.queued.length === 1 ? found : undefined))),
              );
              yield* eventually(
                client["replyLater.list"]().pipe(
                  Effect.map((list) =>
                    list.length === 2 && list.every((item) => item.draft?.status === "pending")
                      ? true
                      : undefined,
                  ),
                ),
              );
              yield* settle;
              expect(rules.runTurns()).toHaveLength(0);
              expect(rules.draftTurns()).toHaveLength(1);
              return thread.queued[0]!.jobId;
            }),
          { fake, home },
        );
        expect(jobId).toBeDefined();
        rules.agent.authenticated = true;
        rules.agent.script = answer;
        yield* withRulesOnNewMail(
          rules,
          (harness) =>
            Effect.gen(function* () {
              const run = yield* harness.runTurn(1);
              expect(runIdsOf(run)).toEqual([yield* harness.idOf("This week in news")]);
              const drafted = yield* eventually(
                harness.client["replyLater.list"]().pipe(
                  Effect.map((list) =>
                    list.length === 2 && list.every((item) => item.draft?.status === "ready")
                      ? list
                      : undefined,
                  ),
                ),
              );
              expect(drafted.map((item) => item.subject).toSorted()).toEqual([
                "Already there",
                "Lunch on Friday?",
              ]);
              const detail = yield* idleWithQueue(harness, newsletters, 0);
              const messages = detail.items.filter((item) => item._tag === "UserMessage");
              expect(messages).toHaveLength(1);
              expect(messages[0]).toMatchObject({ jobId, outcome: "succeeded" });
              yield* settle;
              expect(rules.triageTurns()).toHaveLength(1);
              expect(rules.runTurns()).toHaveLength(1);
              expect(rules.draftTurns()).toHaveLength(3);
            }),
          { fake, home, setup: false },
        );
      });
    },
    20_000,
  );
});
