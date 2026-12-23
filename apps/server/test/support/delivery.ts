import { NodeHttpServer } from "@effect/platform-node";
import type {
  AccountId,
  AppNotification,
  AssistantThread,
  MailEvent,
  MailRule,
  MailRuleId,
  MailboxId,
  MessageId,
  ThreadDetail,
} from "@kinglet/contracts";
import { Deferred, Effect, Layer, type Scope, Stream } from "effect";
import { HttpRouter } from "effect/http";
import { SqlClient } from "effect/sql";
import { AgentMcp } from "../../src/agents/AgentMcp.ts";
import {
  AgentProviderError,
  type RuntimeEvent,
  type TurnInput,
} from "../../src/agents/AgentProvider.ts";
import { AgentStore } from "../../src/agents/AgentStore.ts";
import { McpRoute } from "../../src/agents/mcp/McpRoute.ts";
import { MailEvents } from "../../src/mail/MailEvents.ts";
import { MailSync } from "../../src/mail/MailSync.ts";
import { MailArrivals, type Arrival } from "../../src/mail/MailArrivals.ts";
import { MailStore } from "../../src/mail/MailStore.ts";
import { MailDelivery } from "../../src/notifications/MailDelivery.ts";
import { FakeAgent } from "./FakeAgent.ts";
import { FakeMailServer } from "./FakeMailServer.ts";
import {
  eventually,
  inboxScope,
  input,
  makeClient,
  withFreshTriageStart,
  type Client,
} from "./mailClient.ts";
import { call, connect } from "./mcpClient.ts";
import { buildTestApp, type TestAppOptions } from "./testApp.ts";

export const jane = { name: "Jane Doe", address: "jane@example.com" };
export const john = { name: "John Doe", address: "john@example.com" };
export const news = { name: "Weekly News", address: "news@example.org" };
export const shop = { name: "Example Shop", address: "shop@example.com" };

export const newsletters: MailRule = {
  id: "rule-newsletters" as MailRuleId,
  name: "Newsletters",
  prompt: "Archive newsletters.",
  accountIds: [],
  level: "cleanup",
  onNewMail: true,
};

export interface Answer {
  readonly category?: string;
  readonly rule?: string;
}

export type Step = "complete" | "fail";

const RUN_MARK = "run of one of the user's mail rules";

export const isTriage = (turn: TurnInput) => turn.text.includes("<emails>");
export const isRun = (turn: TurnInput) => turn.systemPrompt.includes(RUN_MARK);

export const emailsOf = (turn: TurnInput | undefined) =>
  turn === undefined
    ? []
    : (JSON.parse(
        turn.text.slice(turn.text.indexOf("<emails>") + 8, turn.text.indexOf("</emails>")),
      ) as ReadonlyArray<{ readonly id: string; readonly subject: string }>);

export const runIdsOf = (turn: TurnInput | undefined) =>
  turn === undefined
    ? []
    : [...turn.text.matchAll(/messageId (\S+):/g)].map((match) => match[1] as MessageId);

const replyWith = (n: number, text: string) =>
  Stream.fromIterable<RuntimeEvent>([
    { _tag: "SessionStarted", sessionId: `s${n}` },
    { _tag: "MessageCompleted", messageId: `m${n}`, text },
    { _tag: "TurnCompleted", usage: null },
  ]);

export interface DeliveryAgent {
  answers: Record<string, Answer>;
  gateTriage: boolean;
  gateRuns: boolean;
  failTriage: boolean;
  other: (turn: TurnInput, n: number) => Stream.Stream<RuntimeEvent, AgentProviderError>;
  readonly agent: FakeAgent;
  readonly openTriage: (n: number) => Effect.Effect<void>;
  readonly finishRun: (n: number, step?: Step) => Effect.Effect<void>;
  readonly triageTurns: () => ReadonlyArray<TurnInput>;
  readonly runTurns: () => ReadonlyArray<TurnInput>;
}

export const deliveryAgent = (answers: Record<string, Answer> = {}): DeliveryAgent => {
  const triageGates = new Map<number, Deferred.Deferred<void>>();
  const runGates = new Map<number, Deferred.Deferred<Step>>();
  let triages = 0;
  let runs = 0;
  const gate = <A>(gates: Map<number, Deferred.Deferred<A>>, n: number) => {
    const existing = gates.get(n);
    if (existing !== undefined) return existing;
    const created = Deferred.makeUnsafe<A>();
    gates.set(n, created);
    return created;
  };
  const triage = (turn: TurnInput, n: number, index: number) => {
    const answer = Stream.suspend(() =>
      state.failTriage
        ? Stream.fail(new AgentProviderError({ reason: "protocol", message: "Agent crashed" }))
        : replyWith(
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
          ),
    );
    return state.gateTriage
      ? Stream.unwrap(Deferred.await(gate(triageGates, index)).pipe(Effect.as(answer)))
      : answer;
  };
  const runTurn = (run: number) => {
    const steps = state.gateRuns
      ? Stream.fromEffect(Deferred.await(gate(runGates, run)))
      : Stream.succeed<Step>("complete");
    return Stream.concat(
      Stream.make<[RuntimeEvent]>({ _tag: "SessionStarted", sessionId: `run${run}` }),
      steps.pipe(
        Stream.flatMap((step) =>
          step === "fail"
            ? Stream.fail(new AgentProviderError({ reason: "protocol", message: "Agent crashed" }))
            : Stream.fromIterable<RuntimeEvent>([
                { _tag: "MessageCompleted", messageId: `r${run}`, text: `Report ${run}` },
                { _tag: "TurnCompleted", usage: null },
              ]),
        ),
      ),
    );
  };
  const agent = new FakeAgent("claude", (turn, n) => {
    if (isTriage(turn)) return triage(turn, n, ++triages);
    if (isRun(turn)) return runTurn(++runs);
    return state.other(turn, n);
  });
  const state: DeliveryAgent = {
    answers,
    gateTriage: false,
    gateRuns: false,
    failTriage: false,
    other: (_turn, n) => replyWith(n, "Done."),
    agent,
    openTriage: (n) => Deferred.succeed(gate(triageGates, n), undefined).pipe(Effect.asVoid),
    finishRun: (n, step = "complete") =>
      Deferred.succeed(gate(runGates, n), step).pipe(Effect.asVoid),
    triageTurns: () => agent.turns.filter(isTriage),
    runTurns: () => agent.turns.filter(isRun),
  };
  return state;
};

export const askApproval = (turn: TurnInput, n: number) =>
  Stream.concat(
    Stream.make<[RuntimeEvent]>({ _tag: "SessionStarted", sessionId: `ask${n}` }),
    Stream.fromEffect(
      turn.requestApproval({ toolName: "move_messages", detail: "Archive the newsletter" }),
    ).pipe(Stream.flatMap(() => Stream.never)),
  );

export type DeliveryServices =
  | Scope.Scope
  | MailStore
  | MailSync
  | MailArrivals
  | MailDelivery
  | MailEvents
  | AgentStore
  | SqlClient.SqlClient;

export interface DeliveryHarness {
  readonly client: Client;
  readonly accountId: AccountId;
  readonly inboxId: MailboxId;
  readonly fake: FakeMailServer;
  readonly received: Array<AppNotification>;
  readonly events: Array<MailEvent>;
  readonly arrive: (
    mail: ReadonlyArray<readonly [string, Parameters<FakeMailServer["deliver"]>[2]]>,
  ) => Effect.Effect<ReadonlyArray<MessageId>>;
  readonly idOf: (subject: string) => Effect.Effect<MessageId>;
  readonly arrivalOf: (id: MessageId) => Effect.Effect<Arrival>;
  readonly arrivalWhen: (
    id: MessageId,
    check: (arrival: Arrival) => boolean,
  ) => Effect.Effect<Arrival>;
  readonly announced: () => ReadonlyArray<string>;
  readonly announcedNow: (subjects: ReadonlyArray<string>) => Effect.Effect<void>;
  readonly saveRules: (rules: ReadonlyArray<MailRule>) => Effect.Effect<void>;
  readonly ruleThread: (rule: MailRule) => Effect.Effect<AssistantThread>;
  readonly detail: (thread: AssistantThread) => Effect.Effect<ThreadDetail>;
  readonly runTurn: (count: number) => Effect.Effect<TurnInput>;
  readonly archiveInRun: (turn: TurnInput) => Effect.Effect<void>;
}

export const holdBack = (
  messageIds: ReadonlyArray<MessageId>,
  options: { readonly processing?: "waiting" | "job"; readonly threadId?: string } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = Date.now();
    for (const messageId of messageIds) {
      yield* sql`
        INSERT INTO mail_arrivals (id, account_id, mailbox_id, uid_validity, uid, message_id,
          message_id_header, stored_at, deadline_at, processing, job_id, thread_id, alert)
        SELECT ${`held-${messageId}`}, m.account_id, m.mailbox_id, b.uid_validity, m.uid, m.id,
          m.message_id, ${new Date(now).toISOString()}, ${new Date(now + 3_600_000).toISOString()},
          ${options.processing ?? "job"}, 'job-held', ${options.threadId ?? null}, 'quiet'
        FROM messages m JOIN mailboxes b ON b.id = m.mailbox_id WHERE m.id = ${messageId}
        ON CONFLICT (mailbox_id, uid_validity, uid) DO UPDATE SET
          released_at = NULL, release_reason = NULL, hold = NULL, processing = excluded.processing,
          job_id = excluded.job_id, thread_id = excluded.thread_id,
          deadline_at = excluded.deadline_at
      `;
    }
  }).pipe(Effect.orDie);

export const releaseHeld = (messageIds: ReadonlyArray<MessageId>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE mail_arrivals SET released_at = ${new Date().toISOString()},
        release_reason = 'deadline', hold = 'usageLimit'
      WHERE ${sql.in("message_id", messageIds)}
    `;
  }).pipe(Effect.orDie);

export const announcedSubjects = (received: ReadonlyArray<AppNotification>) =>
  received.flatMap((notification) =>
    notification._tag === "NewMail" ? notification.messages.map((message) => message.subject) : [],
  );

export const settle = Effect.sleep("300 millis");

export const withDelivery = <A, E>(
  agent: DeliveryAgent,
  body: (harness: DeliveryHarness) => Effect.Effect<A, E, DeliveryServices>,
  options: {
    readonly fake?: FakeMailServer;
    readonly home?: string;
    readonly setup?: boolean;
    readonly app?: Omit<TestAppOptions, "fake" | "agents" | "home">;
  } = {},
) => {
  const fake = options.fake ?? new FakeMailServer();
  if (options.fake === undefined) fake.deliver("INBOX", "Already there", { from: jane });
  const app = buildTestApp(
    {
      fake,
      agents: [agent.agent.adapter],
      deliveryDeadline: "30 seconds",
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
    const received: Array<AppNotification> = [];
    const events: Array<MailEvent> = [];
    yield* client["notifications.events"]().pipe(
      Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
      Effect.forkScoped,
    );
    yield* client["mail.events"]().pipe(
      Stream.runForEach((event) => Effect.sync(() => events.push(event))),
      Effect.forkScoped,
    );
    yield* Effect.sleep("100 millis");
    if (options.setup !== false) yield* client["accounts.addImap"](input);
    const scope = yield* inboxScope(client);
    yield* eventually(
      client["accounts.list"]().pipe(
        Effect.map((accounts) =>
          accounts.length > 0 &&
          accounts.every(
            (account) =>
              account.syncStatus._tag === "idle" && account.syncStatus.lastSyncedAt !== null,
          )
            ? true
            : undefined,
        ),
      ),
    );
    const store = yield* MailStore;
    const arrivals = yield* MailArrivals;
    if (scope._tag !== "mailbox") return yield* Effect.die("no inbox");
    const inboxId = scope.mailboxId;
    const accountId = (yield* client["accounts.list"]())[0]!.id;
    const idOf = (subject: string) =>
      eventually(
        Effect.gen(function* () {
          const all = yield* store.inboxMessagesAbove(inboxId, 0);
          return all.find((message) => message.summary.subject === subject)?.summary.id;
        }),
      );
    const arrivalWhen = (id: MessageId, check: (arrival: Arrival) => boolean) =>
      eventually(
        arrivals.list().pipe(
          Effect.map((all) => {
            const found = all.find((arrival) => arrival.messageId === id);
            return found !== undefined && check(found) ? found : undefined;
          }),
        ),
      );
    const arrive: DeliveryHarness["arrive"] = (mail) =>
      Effect.gen(function* () {
        for (const [subject, deliver] of mail)
          fake.deliver("INBOX", subject, { date: new Date(), ...deliver });
        fake.signal();
        return yield* Effect.forEach(mail, ([subject]) => idOf(subject));
      });
    const ruleThread = (rule: MailRule) =>
      eventually(
        client["threads.list"]().pipe(
          Effect.map((threads) => threads.find((thread) => thread.ruleId === rule.id)),
        ),
      );
    const runTurn = (count: number) =>
      eventually(
        Effect.sync(() =>
          agent.runTurns().length >= count ? agent.runTurns()[count - 1] : undefined,
        ),
      );
    const archiveInRun = (turn: TurnInput) =>
      Effect.gen(function* () {
        if (turn.mcp === null) return yield* Effect.die("no MCP endpoint");
        const mcp = yield* connect(turn.mcp);
        const result = yield* call(mcp, "move_messages", {
          messageIds: runIdsOf(turn),
          destination: "archive",
        });
        if (result.isError) return yield* Effect.die(result.text);
      }).pipe(Effect.scoped, Effect.orDie);
    return yield* body({
      client,
      accountId,
      inboxId,
      fake,
      received,
      events,
      arrive,
      idOf,
      arrivalOf: (id) => arrivalWhen(id, () => true),
      arrivalWhen,
      announced: () => announcedSubjects(received),
      announcedNow: (subjects) =>
        eventually(
          Effect.sync(() => {
            const all = announcedSubjects(received);
            return subjects.every((subject) => all.includes(subject)) ? true : undefined;
          }),
        ),
      saveRules: (list) =>
        Effect.gen(function* () {
          const wasOn = (yield* client["settings.get"]()).assistant.autoTriage;
          const save = client["settings.update"]({
            patch: { assistant: { autoTriage: true, rules: list } },
          });
          yield* wasOn
            ? save
            : withFreshTriageStart(save).pipe(Effect.provideService(MailStore, store));
        }).pipe(Effect.orDie),
      ruleThread,
      detail: (thread) => client["threads.get"]({ threadId: thread.id }).pipe(Effect.orDie),
      runTurn,
      archiveInRun,
    });
  }).pipe(Effect.scoped, Effect.provide(server));
};
