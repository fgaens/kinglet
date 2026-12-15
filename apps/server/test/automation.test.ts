import { it } from "@effect/vitest";
import type { IsoDateTime, UsageWindow } from "@kinglet/contracts";
import { Effect, type Scope, Stream } from "effect";
import { describe, expect } from "vitest";
import type { RuntimeEvent } from "../src/agents/AgentProvider.ts";
import { FakeAgent, reply, type Script } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const jane = { name: "Jane Doe", address: "jane@example.org" };
const news = { name: "Weekly News", address: "news@example.org" };

const isTriage = (text: string) => text.includes("<emails>");

const labelling =
  (categories: Record<string, string>): Script =>
  (turn, n) => {
    if (!isTriage(turn.text)) return reply("s", "Friday works for me.")(turn, n);
    const emails = JSON.parse(
      turn.text.slice(turn.text.indexOf("<emails>") + 8, turn.text.indexOf("</emails>")),
    ) as ReadonlyArray<{ readonly id: string; readonly subject: string }>;
    return reply(
      "s",
      JSON.stringify(
        emails.map((email) => ({
          id: email.id,
          category: categories[email.subject] ?? "read",
          reason: "Because",
        })),
      ),
    )(turn, n);
  };

const triageTurns = (agent: FakeAgent) => agent.turns.filter((turn) => isTriage(turn.text));
const draftTurns = (agent: FakeAgent) => agent.turns.filter((turn) => !isTriage(turn.text));

const withAutomation = <A, E>(
  agent: FakeAgent,
  body: (client: Client, fake: FakeMailServer) => Effect.Effect<A, E, Scope.Scope>,
  seed: (fake: FakeMailServer) => void = () => undefined,
) => {
  const fake = new FakeMailServer();
  fake.deliver("INBOX", "Already there", { from: jane });
  seed(fake);
  return Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client["accounts.addImap"](input);
    const scope = yield* inboxScope(client);
    yield* eventually(
      client["messages.list"]({ scope, limit: 50 }).pipe(
        Effect.map((result) => (result.messages.length > 0 ? true : undefined)),
      ),
    );
    return yield* body(client, fake);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake, agents: [agent.adapter] })));
};

const arrive = (
  client: Client,
  fake: FakeMailServer,
  subject: string,
  options: Parameters<FakeMailServer["deliver"]>[2] = { from: jane },
) =>
  Effect.gen(function* () {
    fake.deliver("INBOX", subject, options);
    fake.signal();
    const scope = yield* inboxScope(client);
    yield* eventually(
      client["messages.list"]({ scope, limit: 50 }).pipe(
        Effect.map((result) =>
          result.messages.some((message) => message.subject === subject) ? true : undefined,
        ),
      ),
    );
  });

const settle = Effect.sleep("150 millis");

const labelOf = (client: Client, subject: string) =>
  Effect.gen(function* () {
    const scope = yield* inboxScope(client);
    const { messages } = yield* client["messages.list"]({ scope, limit: 50 });
    const id = messages.find((message) => message.subject === subject)?.id;
    return (yield* client["triage.list"]()).find((label) => label.messageId === id)?.category;
  });

const on = (assistant: { readonly autoTriage?: boolean; readonly autoDraft?: boolean }) => ({
  patch: { assistant },
});

const window = (id: string, label: string, usedPercent: number): UsageWindow => ({
  id,
  kind: "weekly",
  label,
  usedPercent,
  resetsAt: null as IsoDateTime | null,
  windowDurationMins: null,
});

describe("automatic triage", () => {
  it.live("does nothing while it is off", () => {
    const claude = new FakeAgent("claude", labelling({}));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* arrive(client, fake, "Lunch on Friday?");
        yield* settle;
        expect(claude.turns).toHaveLength(0);
      }),
    );
  });

  it.live("labels new Inbox mail and leaves older, read and Feed mail alone", () => {
    const claude = new FakeAgent("claude", labelling({ "Lunch on Friday?": "reply" }));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* client["senders.setDestination"]({
          addresses: [news.address],
          destination: "feed",
        });
        yield* client["settings.update"](on({ autoTriage: true }));
        yield* settle;
        expect(claude.turns).toHaveLength(0);

        yield* arrive(client, fake, "This week", { from: news });
        yield* arrive(client, fake, "Read elsewhere", { from: jane, flags: { seen: true } });
        yield* settle;
        expect(claude.turns).toHaveLength(0);

        yield* arrive(client, fake, "Lunch on Friday?");
        expect(
          yield* eventually(
            labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
          ),
        ).toBe("reply");
        expect(triageTurns(claude)).toHaveLength(1);
        expect(claude.turns[0]?.text).toContain("Lunch on Friday?");
        expect(claude.turns[0]?.text).not.toContain("Already there");
        expect(claude.turns[0]?.text).not.toContain("This week");
        expect(claude.turns[0]?.text).not.toContain("Read elsewhere");
        yield* settle;
        expect(draftTurns(claude)).toHaveLength(0);
        expect(yield* client["replyLater.list"]()).toEqual([]);
      }),
    );
  });
});

describe("automatic reply drafts", () => {
  it.live("drafts a reply for mail labelled reply and sends nothing", () => {
    const claude = new FakeAgent(
      "claude",
      labelling({ "Lunch on Friday?": "reply", "Your receipt": "updates" }),
    );
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* client["settings.update"](on({ autoTriage: true, autoDraft: true }));
        yield* arrive(client, fake, "Your receipt");
        yield* arrive(client, fake, "Lunch on Friday?");
        const entry = yield* eventually(
          client["replyLater.list"]().pipe(
            Effect.map((list) => (list[0]?.draft?.status === "ready" ? list[0] : undefined)),
          ),
        );
        expect(entry.subject).toBe("Lunch on Friday?");
        expect(entry.draft).toMatchObject({ text: "Friday works for me.", provider: "claude" });
        expect(yield* client["replyLater.list"]()).toHaveLength(1);
        expect(draftTurns(claude)).toHaveLength(1);
        expect(fake.sent).toEqual([]);
      }),
    );
  });

  it.live("needs automatic triage to be on", () => {
    const claude = new FakeAgent("claude", labelling({ "Lunch on Friday?": "reply" }));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* client["settings.update"](on({ autoDraft: true }));
        yield* arrive(client, fake, "Lunch on Friday?");
        yield* settle;
        expect(claude.turns).toHaveLength(0);
      }),
    );
  });
});

describe("automation usage guard", () => {
  it.live("skips new mail while a usage window is almost full", () => {
    const claude = new FakeAgent("claude", labelling({}));
    claude.usageProbe = Effect.succeed({
      plan: "max",
      windows: [window("seven_day", "Weekly", 92)],
      unavailable: null,
    });
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* client["usage.refresh"]();
        yield* client["settings.update"](on({ autoTriage: true, autoDraft: true }));
        yield* arrive(client, fake, "Lunch on Friday?");
        yield* settle;
        expect(claude.turns).toHaveLength(0);
        expect(yield* labelOf(client, "Lunch on Friday?")).toBeUndefined();

        claude.usageProbe = Effect.succeed({
          plan: "max",
          windows: [window("seven_day", "Weekly", 40)],
          unavailable: null,
        });
        yield* client["usage.refresh"]();
        yield* arrive(client, fake, "Dinner on Saturday?");
        yield* eventually(
          labelOf(client, "Dinner on Saturday?").pipe(Effect.map((label) => label ?? undefined)),
        );
        expect(claude.turns[0]?.text).not.toContain("Lunch on Friday?");
      }),
    );
  });

  it.live("stops drafting once a draft pushes a usage window over the limit", () => {
    const label = labelling({ "Lunch on Friday?": "reply", "Dinner on Saturday?": "reply" });
    const claude = new FakeAgent("claude", (turn, n) =>
      isTriage(turn.text)
        ? label(turn, n)
        : Stream.concat(
            Stream.make<Array<RuntimeEvent>>({
              _tag: "UsageUpdated",
              windows: [window("seven_day", "Weekly", 92)],
            }),
            reply("s", "Friday works for me.")(turn, n),
          ),
    );
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* client["settings.update"](on({ autoTriage: true, autoDraft: true }));
        fake.deliver("INBOX", "Lunch on Friday?", { from: jane });
        fake.deliver("INBOX", "Dinner on Saturday?", { from: jane });
        fake.signal();
        yield* eventually(
          client["replyLater.list"]().pipe(
            Effect.map((list) => (list[0]?.draft?.status === "ready" ? true : undefined)),
          ),
        );
        const waiting = yield* eventually(
          client["replyLater.list"]().pipe(
            Effect.map((list) =>
              list.some((entry) => entry.draft?.status === "pending") ? undefined : list,
            ),
          ),
        );
        yield* settle;
        expect(triageTurns(claude)).toHaveLength(1);
        expect(draftTurns(claude)).toHaveLength(1);
        expect(waiting.map((entry) => entry.draft?.status ?? "none").toSorted()).toEqual([
          "none",
          "ready",
        ]);
      }),
    );
  });

  it.live("runs when the agent reports no usage", () => {
    const claude = new FakeAgent("claude", labelling({}));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* client["settings.update"](on({ autoTriage: true }));
        yield* arrive(client, fake, "Lunch on Friday?");
        expect(
          yield* eventually(
            labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
          ),
        ).toBe("read");
      }),
    );
  });
});

describe("automation with smart notifications", () => {
  it.live("spends one triage turn on a message both want labelled", () => {
    const claude = new FakeAgent("claude", labelling({ "Lunch on Friday?": "action" }));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* client["settings.update"]({
          patch: { notifications: { newMail: "smart" }, assistant: { autoTriage: true } },
        });
        yield* arrive(client, fake, "Lunch on Friday?");
        yield* eventually(
          labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
        );
        yield* settle;
        expect(triageTurns(claude)).toHaveLength(1);
      }),
    );
  });
});
