import { it } from "@effect/vitest";
import type { MailRule, MailRuleId, MessageId, TriageError } from "@kinglet/contracts";
import { Effect, Exit, type Scope } from "effect";
import { describe, expect } from "vitest";
import { MailTriage } from "../src/agents/MailTriage.ts";
import { parseTriage } from "../src/agents/triagePrompt.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import { FakeAgent, reply, type Script } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const ids = ["a", "b", "c"].map((id) => id as MessageId);

describe("parseTriage", () => {
  it("reads labels from an answer with prose around the JSON", () => {
    const text = `Sure:\n[{"id":"a","category":"Reply","reason":"Asks when you are free"},{"id":"b","category":"promotions"}]\nDone.`;
    expect(parseTriage(text, ids)).toEqual([
      { messageId: "a", category: "reply", reason: "Asks when you are free", ruleId: null },
      { messageId: "b", category: "promotions", reason: "", ruleId: null },
    ]);
  });

  it("drops foreign ids, unknown categories and duplicates", () => {
    const text = JSON.stringify([
      { id: "x", category: "reply", reason: "" },
      { id: "a", category: "urgent", reason: "" },
      { id: "b", category: "updates", reason: "Receipt" },
      { id: "b", category: "reply", reason: "Again" },
      { id: "c" },
    ]);
    expect(parseTriage(text, ids)).toEqual([
      { messageId: "b", category: "updates", reason: "Receipt", ruleId: null },
    ]);
  });

  it("truncates long reasons and survives answers without JSON", () => {
    const [label] = parseTriage(
      JSON.stringify([{ id: "a", category: "read", reason: "word ".repeat(60) }]),
      ids,
    );
    expect(label?.reason.length).toBe(120);
    expect(parseTriage("I cannot help with that [sic].", ids)).toEqual([]);
  });

  it("keeps the label when the rule is not a text", () => {
    const rules = {
      rules: [{ id: "rule-news" as MailRuleId, name: "Newsletters", prompt: "Archive them." }],
      allowed: new Map(ids.map((id) => [id, ["rule-news" as MailRuleId]] as const)),
    };
    const text = JSON.stringify([
      { id: "a", category: "read", reason: "", rule: false },
      { id: "b", category: "promotions", reason: "", rule: ["rule-news"] },
      { id: "c", category: "promotions", reason: "", rule: "Newsletters" },
    ]);
    expect(parseTriage(text, ids, rules)).toEqual([
      { messageId: "a", category: "read", reason: "", ruleId: null },
      { messageId: "b", category: "promotions", reason: "", ruleId: null },
      { messageId: "c", category: "promotions", reason: "", ruleId: "rule-news" },
    ]);
  });

  it("finds the labels between other bracketed text", () => {
    const text = `See [1] for the rules.\n[{"id":"a","category":"read","reason":"Weekly [digest]"}]\nThanks [bot]`;
    expect(parseTriage(text, ids)).toEqual([
      { messageId: "a", category: "read", reason: "Weekly [digest]", ruleId: null },
    ]);
    expect(parseTriage(`${"[".repeat(5000)}${"]".repeat(5000)} [x`, ids)).toEqual([]);
  });
});

const labelAll =
  (category: string): Script =>
  (turn) => {
    const sent = [...turn.text.matchAll(/"id": "([^"]+)"/g)].map((match) => match[1]);
    return reply("s", JSON.stringify(sent.map((id) => ({ id, category, reason: "Because" }))))(
      turn,
      1,
    );
  };

const withTriage = <A, E>(
  agent: FakeAgent,
  body: (client: Client) => Effect.Effect<A, E, Scope.Scope | MailTriage | MailStore>,
  more: ReadonlyArray<string> = [],
) => {
  const fake = new FakeMailServer();
  fake.deliver("INBOX", "Lunch on Friday?");
  fake.deliver("INBOX", "Your receipt");
  for (const subject of more) fake.deliver("INBOX", subject);
  return Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client["accounts.addImap"](input);
    const scope = yield* inboxScope(client);
    yield* eventually(
      client["messages.list"]({ scope, limit: 10 }).pipe(
        Effect.map((result) => (result.messages.length === 2 + more.length ? result : undefined)),
      ),
    );
    return yield* body(client);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, agents: [agent.adapter] })));
};

const failure = <A>(exit: Exit.Exit<A, TriageError>) =>
  Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail"
    ? exit.cause.reasons[0].error
    : undefined;

describe("mail triage", () => {
  it.live("labels untriaged inbox messages with one tool-less turn", () => {
    const claude = new FakeAgent("claude", labelAll("reply"));
    return withTriage(claude, (client) =>
      Effect.gen(function* () {
        const result = yield* client["triage.run"]({ provider: "claude" });
        expect(result).toEqual({ triaged: 2, remaining: 0 });
        const labels = yield* client["triage.list"]();
        expect(labels.map((label) => label.category)).toEqual(["reply", "reply"]);
        expect(labels[0]?.provider).toBe("claude");
        expect(claude.turns[0]?.mcp).toBeNull();
        expect(claude.turns[0]?.text).toContain("Lunch on Friday?");

        const again = yield* client["triage.run"]({ provider: "claude" });
        expect(again).toEqual({ triaged: 0, remaining: 0 });
        expect(claude.turns).toHaveLength(1);
      }),
    );
  });

  it.live("fails without storing when the answer holds no valid label", () => {
    const claude = new FakeAgent("claude", reply("s", "Here is my opinion."));
    return withTriage(claude, (client) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(client["triage.run"]({ provider: "claude" }));
        expect(failure(exit)?.reason).toBe("invalidAnswer");
        expect(yield* client["triage.list"]()).toEqual([]);
      }),
    );
  });

  it.live("refuses an unavailable provider", () => {
    const codex = new FakeAgent("codex", labelAll("read"));
    codex.authenticated = false;
    return withTriage(codex, (client) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(client["triage.run"]({ provider: "codex" }));
        expect(failure(exit)).toMatchObject({ reason: "unavailable", message: "Sign in first" });
        expect(codex.turns).toHaveLength(0);
      }),
    );
  });
});

const newsletters: MailRule = {
  id: "rule-newsletters" as MailRuleId,
  name: "Newsletters",
  prompt: "Move newsletters to Trash.",
  accountIds: [],
  level: "cleanup",
  onNewMail: true,
};

const picking =
  (rules: Record<string, string>): Script =>
  (turn) => {
    const emails = JSON.parse(
      turn.text.slice(turn.text.indexOf("<emails>") + 8, turn.text.indexOf("</emails>")),
    ) as ReadonlyArray<{ readonly id: string; readonly subject: string }>;
    return reply(
      "s",
      JSON.stringify(
        emails.map((email) => ({
          id: email.id,
          category: "read",
          reason: "Because",
          ...(rules[email.subject] === undefined ? {} : { rule: rules[email.subject] }),
        })),
      ),
    )(turn, 1);
  };

describe("rule picks for mail without a label", () => {
  it.live("stores every pick, also no rule, and asks no second turn for the same mail", () => {
    const claude = new FakeAgent(
      "claude",
      picking({ "This week in news": newsletters.id, "Your statement": newsletters.id }),
    );
    return withTriage(
      claude,
      (client) =>
        Effect.gen(function* () {
          yield* client["settings.update"]({
            patch: { assistant: { autoTriage: true, rules: [newsletters] } },
          });
          const scope = yield* inboxScope(client);
          const { messages } = yield* client["messages.list"]({ scope, limit: 10 });
          const idOf = (subject: string) =>
            messages.find((message) => message.subject === subject)!.id;
          const feed = idOf("This week in news");
          const paperTrail = idOf("Your statement");
          const screened = idOf("Your account has been deleted");
          const entries = [feed, paperTrail, screened].map((id) => ({ id, label: false }));
          const triage = yield* MailTriage;
          const store = yield* MailStore;

          const first = yield* triage.newMail("claude", entries);
          expect(claude.turns).toHaveLength(1);
          expect(first._tag === "answered" && [...first.answers.values()]).toEqual([
            { label: null, ruleId: newsletters.id },
            { label: null, ruleId: newsletters.id },
            { label: null, ruleId: null },
          ]);
          const picks = yield* store.rulePicksAmong([feed, paperTrail, screened]);
          expect([feed, paperTrail, screened].map((id) => picks.get(id))).toEqual([
            newsletters.id,
            newsletters.id,
            "",
          ]);
          expect(yield* client["triage.list"]()).toEqual([]);

          const again = yield* triage.newMail("claude", entries);
          expect(claude.turns).toHaveLength(1);
          expect(again).toEqual(first);
        }),
      ["This week in news", "Your statement", "Your account has been deleted"],
    );
  });
});
