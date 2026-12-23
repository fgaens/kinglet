import { it } from "@effect/vitest";
import type { EnvironmentHealth, IsoDateTime, MessageId, UsageWindow } from "@kinglet/contracts";
import { Deferred, Effect, type Scope, Stream, SubscriptionRef } from "effect";
import { describe, expect } from "vitest";
import { AgentProviderError, type RuntimeEvent } from "../src/agents/AgentProvider.ts";
import { MailAutomation } from "../src/agents/MailAutomation.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import { FakeAgent, reply, type Script } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import {
  eventually,
  inboxScope,
  input,
  makeClient,
  withFreshTriageStart,
  type Client,
} from "./support/mailClient.ts";
import { makeTempHome, makeTestApp, type TestAppOptions } from "./support/testApp.ts";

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

const subjectsOf = (turn: { readonly text: string } | undefined) =>
  turn === undefined
    ? []
    : (
        JSON.parse(
          turn.text.slice(turn.text.indexOf("<emails>") + 8, turn.text.indexOf("</emails>")),
        ) as ReadonlyArray<{ readonly subject: string }>
      ).map((email) => email.subject);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const draftTurns = (agent: FakeAgent) => agent.turns.filter((turn) => !isTriage(turn.text));

const withAutomation = <A, E>(
  agent: FakeAgent,
  body: (
    client: Client,
    fake: FakeMailServer,
  ) => Effect.Effect<A, E, Scope.Scope | MailAutomation | MailStore>,
  seed: (fake: FakeMailServer) => void = () => undefined,
  options: Pick<TestAppOptions, "automationRecheck"> = {},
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
  }).pipe(
    Effect.scoped,
    Effect.provide(makeTestApp({ fake, agents: [agent.adapter], ...options })),
  );
};

const inboxReady = (client: Client) =>
  Effect.gen(function* () {
    const scope = yield* inboxScope(client);
    yield* eventually(
      client["messages.list"]({ scope, limit: 50 }).pipe(
        Effect.map((result) => (result.messages.length > 0 ? true : undefined)),
      ),
    );
  });

const session = <A, E>(
  options: TestAppOptions,
  body: (client: Client) => Effect.Effect<A, E, Scope.Scope | MailStore>,
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    return yield* body(client);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp(options)));

const arrive = (
  client: Client,
  fake: FakeMailServer,
  subject: string,
  options: Parameters<FakeMailServer["deliver"]>[2] = { from: jane },
) =>
  Effect.gen(function* () {
    fake.deliver("INBOX", subject, { date: new Date(), ...options });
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

const switchOn = (
  client: Client,
  assistant: { readonly autoTriage?: boolean; readonly autoDraft?: boolean },
) => withFreshTriageStart(client["settings.update"](on(assistant)));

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
        yield* switchOn(client, { autoTriage: true });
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
        yield* switchOn(client, { autoTriage: true, autoDraft: true });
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
  it.live(
    "holds new mail back while a usage window is almost full and handles it afterwards",
    () => {
      const claude = new FakeAgent("claude", labelling({}));
      claude.usageProbe = Effect.succeed({
        plan: "max",
        windows: [window("seven_day", "Weekly", 92)],
        unavailable: null,
      });
      return withAutomation(claude, (client, fake) =>
        Effect.gen(function* () {
          yield* client["usage.refresh"]();
          yield* switchOn(client, { autoTriage: true, autoDraft: true });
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
          expect(yield* labelOf(client, "Lunch on Friday?")).toBe("read");
          expect(triageTurns(claude).flatMap(subjectsOf)).toEqual([
            "Lunch on Friday?",
            "Dinner on Saturday?",
          ]);
        }),
      );
    },
  );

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
        yield* switchOn(client, { autoTriage: true, autoDraft: true });
        fake.deliver("INBOX", "Lunch on Friday?", { from: jane, date: new Date() });
        fake.deliver("INBOX", "Dinner on Saturday?", { from: jane, date: new Date() });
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
        yield* switchOn(client, { autoTriage: true });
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
        yield* withFreshTriageStart(
          client["settings.update"]({
            patch: { notifications: { newMail: "smart" }, assistant: { autoTriage: true } },
          }),
        );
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

describe("where automatic triage picks up", () => {
  it.live("starts at the newest message when triage is switched on", () => {
    const claude = new FakeAgent("claude", labelling({}));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* arrive(client, fake, "While it was off");
        yield* settle;
        yield* switchOn(client, { autoTriage: true });
        yield* settle;
        expect(claude.turns).toHaveLength(0);

        yield* arrive(client, fake, "Lunch on Friday?");
        yield* eventually(
          labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
        );
        expect(triageTurns(claude).map(subjectsOf)).toEqual([["Lunch on Friday?"]]);
      }),
    );
  });

  it.live("starts again at the newest message after the server renumbered the inbox", () => {
    const claude = new FakeAgent("claude", labelling({}));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* switchOn(client, { autoTriage: true });
        const [account] = yield* client["accounts.list"]();
        fake.folders.set("INBOX", {
          path: "INBOX",
          role: "inbox",
          uidValidity: "2",
          nextUid: 1,
          messages: [],
        });
        fake.deliver("INBOX", "Restored", { from: jane, date: new Date() });
        yield* client["accounts.syncNow"]({ accountId: account!.id });
        const scope = yield* inboxScope(client);
        yield* eventually(
          client["messages.list"]({ scope, limit: 50 }).pipe(
            Effect.map((result) =>
              result.messages.map((message) => message.subject).join() === "Restored"
                ? true
                : undefined,
            ),
          ),
        );
        yield* settle;
        expect(claude.turns).toHaveLength(0);

        yield* arrive(client, fake, "After the rebuild");
        yield* eventually(
          labelOf(client, "After the rebuild").pipe(Effect.map((label) => label ?? undefined)),
        );
        expect(triageTurns(claude).map(subjectsOf)).toEqual([["After the rebuild"]]);
      }),
    );
  });

  it.live("keeps its place when the server renumbers the inbox during a triage turn", () => {
    const release = Deferred.makeUnsafe<void>();
    let triages = 0;
    const answer = labelling({});
    const claude = new FakeAgent("claude", (turn, n) =>
      isTriage(turn.text) && ++triages === 1
        ? Stream.unwrap(Deferred.await(release).pipe(Effect.as(answer(turn, n))))
        : answer(turn, n),
    );
    return withAutomation(
      claude,
      (client, fake) =>
        Effect.gen(function* () {
          yield* switchOn(client, { autoTriage: true });
          yield* arrive(client, fake, "Before the rebuild", {
            from: jane,
            messageId: "<before@example.org>",
          });
          yield* eventually(Effect.sync(() => (triages === 1 ? true : undefined)));
          const [account] = yield* client["accounts.list"]();
          fake.folders.set("INBOX", {
            path: "INBOX",
            role: "inbox",
            uidValidity: "2",
            nextUid: 1,
            messages: [],
          });
          fake.deliver("INBOX", "Restored", {
            from: jane,
            date: new Date(),
            messageId: "<restored@example.org>",
          });
          yield* client["accounts.syncNow"]({ accountId: account!.id });
          const scope = yield* inboxScope(client);
          yield* eventually(
            client["messages.list"]({ scope, limit: 50 }).pipe(
              Effect.map((result) =>
                result.messages.map((message) => message.subject).join() === "Restored"
                  ? true
                  : undefined,
              ),
            ),
          );
          yield* Deferred.succeed(release, undefined);
          yield* settle;

          yield* arrive(client, fake, "After the rebuild", {
            from: jane,
            messageId: "<after@example.org>",
          });
          expect(
            yield* eventually(
              labelOf(client, "After the rebuild").pipe(Effect.map((label) => label ?? undefined)),
            ),
          ).toBe("read");
          expect(triageTurns(claude).map(subjectsOf)).toEqual([
            ["Before the rebuild"],
            ["After the rebuild"],
          ]);
        }),
      undefined,
      { automationRecheck: "100 millis" },
    );
  });

  it.live("leaves mail that reached the server while it was off alone, also before a sync", () => {
    const claude = new FakeAgent("claude", labelling({}));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        fake.deliver("INBOX", "Not synced yet", { from: jane, date: new Date() });
        yield* switchOn(client, { autoTriage: true });

        yield* arrive(client, fake, "Lunch on Friday?");
        yield* eventually(
          labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
        );
        expect(triageTurns(claude).map(subjectsOf)).toEqual([["Lunch on Friday?"]]);
        expect(yield* labelOf(client, "Not synced yet")).toBeUndefined();
      }),
    );
  });

  it.live("leaves the unread mail of a newly added account alone", () => {
    const claude = new FakeAgent("claude", labelling({}));
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Waiting in the new account", { from: jane, date: new Date() });
    return session({ fake, agents: [claude.adapter] }, (client) =>
      Effect.gen(function* () {
        yield* switchOn(client, { autoTriage: true });
        yield* client["accounts.addImap"](input);
        yield* inboxReady(client);
        yield* settle;
        expect(claude.turns).toHaveLength(0);

        yield* arrive(client, fake, "Lunch on Friday?");
        yield* eventually(
          labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
        );
        expect(triageTurns(claude).map(subjectsOf)).toEqual([["Lunch on Friday?"]]);
      }),
    );
  });
});

describe("catching up on new mail", () => {
  it.live(
    "handles mail that arrived while Kinglet was closed, 40 at a time and oldest first",
    () => {
      const home = makeTempHome();
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Already there", { from: jane });
      const claude = new FakeAgent("claude", labelling({}));
      const options = { fake, home, agents: [claude.adapter] };
      const mail = Array.from({ length: 50 }, (_, index) => `Mail ${index + 1}`);
      return Effect.gen(function* () {
        yield* session(options, (client) =>
          Effect.gen(function* () {
            yield* client["accounts.addImap"](input);
            yield* switchOn(client, { autoTriage: true });
            yield* inboxReady(client);
            yield* settle;
          }),
        );
        fake.deliver("INBOX", "Too old", { from: jane, date: minutesAgo(10 * 24 * 60) });
        fake.deliver("INBOX", "Read on the phone", {
          from: jane,
          date: minutesAgo(90),
          flags: { seen: true },
        });
        mail.forEach((subject, index) =>
          fake.deliver("INBOX", subject, { from: jane, date: minutesAgo(80 - index) }),
        );
        yield* session(options, (client) =>
          Effect.gen(function* () {
            yield* eventually(
              Effect.sync(() => (triageTurns(claude).length >= 2 ? true : undefined)),
            );
            yield* settle;
            expect(triageTurns(claude).map(subjectsOf)).toEqual([
              mail.slice(0, 40),
              mail.slice(40),
            ]);
            expect(
              yield* eventually(
                labelOf(client, "Mail 50").pipe(Effect.map((label) => label ?? undefined)),
              ),
            ).toBe("read");
          }),
        );
      });
    },
  );

  it.live("handles mail that was held back when Kinglet closed after it opens again", () => {
    const home = makeTempHome();
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Already there", { from: jane });
    const claude = new FakeAgent("claude", labelling({}));
    claude.usageProbe = Effect.succeed({
      plan: "max",
      windows: [window("seven_day", "Weekly", 92)],
      unavailable: null,
    });
    const options = { fake, home, agents: [claude.adapter] };
    return Effect.gen(function* () {
      yield* session(options, (client) =>
        Effect.gen(function* () {
          yield* client["accounts.addImap"](input);
          yield* switchOn(client, { autoTriage: true });
          yield* inboxReady(client);
          yield* client["usage.refresh"]();
          yield* arrive(client, fake, "Lunch on Friday?");
          yield* settle;
          expect(claude.turns).toHaveLength(0);
        }),
      );
      claude.usageProbe = Effect.succeed({
        plan: "max",
        windows: [window("seven_day", "Weekly", 40)],
        unavailable: null,
      });
      yield* session(options, (client) =>
        Effect.gen(function* () {
          expect(
            yield* eventually(
              labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
            ),
          ).toBe("read");
          expect(triageTurns(claude).map(subjectsOf)).toEqual([["Lunch on Friday?"]]);
        }),
      );
    });
  });

  it.live("tries mail again after a failed triage turn, and moves past it after three", () => {
    const answer = labelling({});
    const claude = new FakeAgent("claude", (turn, n) =>
      isTriage(turn.text) && turn.text.includes("Broken on arrival")
        ? Stream.fail(new AgentProviderError({ reason: "protocol", message: "Claude stopped" }))
        : answer(turn, n),
    );
    return withAutomation(
      claude,
      (client, fake) =>
        Effect.gen(function* () {
          yield* switchOn(client, { autoTriage: true });
          yield* arrive(client, fake, "Broken on arrival");
          yield* eventually(
            Effect.sync(() => (triageTurns(claude).length >= 3 ? true : undefined)),
          );
          yield* settle;
          yield* settle;
          expect(triageTurns(claude).map(subjectsOf)).toEqual([
            ["Broken on arrival"],
            ["Broken on arrival"],
            ["Broken on arrival"],
          ]);

          yield* arrive(client, fake, "Lunch on Friday?");
          expect(
            yield* eventually(
              labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
            ),
          ).toBe("read");
          expect(triageTurns(claude).map(subjectsOf).slice(3)).toEqual([["Lunch on Friday?"]]);
          expect(yield* labelOf(client, "Broken on arrival")).toBeUndefined();
        }),
      undefined,
      { automationRecheck: "100 millis" },
    );
  });

  it.live("drafts at most 10 replies while catching up on more than one turn of mail", () => {
    const home = makeTempHome();
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Already there", { from: jane });
    const mail = Array.from({ length: 50 }, (_, index) => `Question ${index + 1}`);
    const claude = new FakeAgent(
      "claude",
      labelling(Object.fromEntries(mail.map((subject) => [subject, "reply"]))),
    );
    const options = { fake, home, agents: [claude.adapter] };
    return Effect.gen(function* () {
      yield* session(options, (client) =>
        Effect.gen(function* () {
          yield* client["accounts.addImap"](input);
          yield* inboxReady(client);
          yield* switchOn(client, { autoTriage: true, autoDraft: true });
        }),
      );
      mail.forEach((subject, index) =>
        fake.deliver("INBOX", subject, { from: jane, date: minutesAgo(80 - index) }),
      );
      yield* session(options, (client) =>
        Effect.gen(function* () {
          yield* eventually(
            Effect.sync(() => (triageTurns(claude).length >= 2 ? true : undefined)),
          );
          const drafted = yield* eventually(
            client["replyLater.list"]().pipe(
              Effect.map((entries) =>
                entries.length >= 10 && entries.every((entry) => entry.draft?.status === "ready")
                  ? entries
                  : undefined,
              ),
            ),
          );
          yield* settle;
          expect(draftTurns(claude)).toHaveLength(10);
          expect(drafted.map((entry) => entry.subject).toSorted()).toEqual(
            mail.slice(40).toSorted(),
          );
        }),
      );
    });
  });

  it.live("keeps a dropped Reply Later entry whose draft the user discarded", () => {
    const home = makeTempHome();
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Already there", { from: jane });
    const mail = Array.from({ length: 50 }, (_, index) => `Question ${index + 1}`);
    const answer = labelling(Object.fromEntries(mail.map((subject) => [subject, "reply"])));
    const release = Deferred.makeUnsafe<void>();
    const claude = new FakeAgent("claude", answer);
    claude.script = (turn, n) =>
      isTriage(turn.text) && triageTurns(claude).length === 2
        ? Stream.unwrap(Deferred.await(release).pipe(Effect.as(answer(turn, n))))
        : answer(turn, n);
    const options = { fake, home, agents: [claude.adapter] };
    return Effect.gen(function* () {
      yield* session(options, (client) =>
        Effect.gen(function* () {
          yield* client["accounts.addImap"](input);
          yield* inboxReady(client);
          yield* switchOn(client, { autoTriage: true, autoDraft: true });
        }),
      );
      mail.forEach((subject, index) =>
        fake.deliver("INBOX", subject, { from: jane, date: minutesAgo(80 - index) }),
      );
      yield* session(options, (client) =>
        Effect.gen(function* () {
          const first = yield* eventually(
            client["replyLater.list"]().pipe(
              Effect.map((entries) =>
                entries.length === 10 && triageTurns(claude).length === 2 ? entries : undefined,
              ),
            ),
          );
          const discarded = first.find((entry) => entry.subject === "Question 31")!;
          yield* client["replyLater.discardDraft"]({ id: discarded.id });
          yield* Deferred.succeed(release, undefined);
          const drafted = yield* eventually(
            client["replyLater.list"]().pipe(
              Effect.map((entries) =>
                entries.filter((entry) => entry.draft?.status === "ready").length === 10
                  ? entries
                  : undefined,
              ),
            ),
          );
          yield* settle;
          expect(draftTurns(claude)).toHaveLength(10);
          expect(drafted.map((entry) => entry.subject).toSorted()).toEqual(
            [...mail.slice(40), "Question 31"].toSorted(),
          );
          expect(drafted.find((entry) => entry.subject === "Question 31")?.draft).toBeNull();
        }),
      );
    });
  });

  it.live("handles held-back mail once an agent signs in", () => {
    const claude = new FakeAgent("claude", labelling({}));
    claude.authenticated = false;
    return withAutomation(
      claude,
      (client, fake) =>
        Effect.gen(function* () {
          yield* switchOn(client, { autoTriage: true });
          yield* arrive(client, fake, "Lunch on Friday?");
          yield* settle;
          expect(claude.turns).toHaveLength(0);

          claude.authenticated = true;
          expect(
            yield* eventually(
              labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
            ),
          ).toBe("read");
        }),
      undefined,
      { automationRecheck: "100 millis" },
    );
  });

  it.live("handles held-back mail at the next check after the usage window resets", () => {
    const claude = new FakeAgent("claude", labelling({}));
    claude.usageProbe = Effect.sync(() => ({
      plan: "max",
      windows: [
        {
          ...window("seven_day", "Weekly", 92),
          resetsAt: new Date(Date.now() + 3_000).toISOString() as IsoDateTime,
        },
      ],
      unavailable: null,
    }));
    return withAutomation(
      claude,
      (client, fake) =>
        Effect.gen(function* () {
          yield* client["usage.refresh"]();
          yield* switchOn(client, { autoTriage: true });
          yield* arrive(client, fake, "Lunch on Friday?");
          yield* settle;
          expect(claude.turns).toHaveLength(0);

          expect(
            yield* eventually(
              labelOf(client, "Lunch on Friday?").pipe(Effect.map((label) => label ?? undefined)),
            ),
          ).toBe("read");
        }),
      undefined,
      { automationRecheck: "100 millis" },
    );
  });
});

describe("automation health", () => {
  const automationOf = (client: Client) =>
    client["environment.get"]().pipe(Effect.map(({ health }) => health));

  const waitFor = (client: Client, check: (health: EnvironmentHealth) => boolean) =>
    eventually(
      automationOf(client).pipe(Effect.map((health) => (check(health) ? health : undefined))),
    );

  it.live("is off while automatic triage is off, also with new mail", () => {
    const claude = new FakeAgent("claude", labelling({}));
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* arrive(client, fake, "Lunch on Friday?");
        yield* settle;
        const health = yield* automationOf(client);
        expect(health.automation).toEqual({ state: { _tag: "off" }, lastTriageAt: null });
        expect(health.status).toBe("ok");
      }),
    );
  });

  it.live("is working during a triage turn and records when it succeeded", () => {
    const release = Deferred.makeUnsafe<void>();
    const answer = labelling({});
    const claude = new FakeAgent("claude", (turn, n) =>
      isTriage(turn.text)
        ? Stream.unwrap(Deferred.await(release).pipe(Effect.as(answer(turn, n))))
        : answer(turn, n),
    );
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* switchOn(client, { autoTriage: true });
        expect((yield* automationOf(client)).automation.state).toEqual({ _tag: "idle" });
        yield* arrive(client, fake, "Lunch on Friday?");
        const working = yield* waitFor(
          client,
          (health) => health.automation.state._tag === "working",
        );
        expect(working.status).toBe("ok");
        expect(working.automation.lastTriageAt).toBeNull();
        const before = Date.now();
        yield* Deferred.succeed(release, undefined);
        const done = yield* waitFor(client, (health) => health.automation.lastTriageAt !== null);
        expect(done.automation.state).toEqual({ _tag: "idle" });
        expect(Date.parse(done.automation.lastTriageAt ?? "")).toBeGreaterThanOrEqual(before);
      }),
    );
  });

  it.live("is held without an agent and needs attention", () => {
    const claude = new FakeAgent("claude", labelling({}));
    claude.installed = false;
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* switchOn(client, { autoTriage: true });
        yield* arrive(client, fake, "Lunch on Friday?");
        const held = yield* waitFor(client, (health) => health.automation.state._tag === "held");
        expect(held.automation.state).toEqual({ _tag: "held", hold: { _tag: "noAgent" } });
        expect(held.status).toBe("attention");
      }),
    );
  });

  it.live("is held by the usage limit with its pause text until the account is removed", () => {
    const claude = new FakeAgent("claude", labelling({}));
    claude.usageProbe = Effect.succeed({
      plan: "max",
      windows: [window("seven_day", "Weekly", 92)],
      unavailable: null,
    });
    return withAutomation(claude, (client, fake) =>
      Effect.gen(function* () {
        yield* client["usage.refresh"]();
        yield* switchOn(client, { autoTriage: true });
        yield* arrive(client, fake, "Lunch on Friday?");
        const held = yield* waitFor(client, (health) => health.automation.state._tag === "held");
        expect(held.automation.state).toEqual({
          _tag: "held",
          hold: { _tag: "usageLimit", pause: "Weekly limit is 92% used" },
        });
        expect(held.status).toBe("degraded");
        expect(claude.turns).toHaveLength(0);

        const [account] = yield* client["accounts.list"]();
        yield* client["accounts.remove"]({ accountId: account!.id });
        const cleared = yield* waitFor(client, (health) => health.automation.state._tag === "idle");
        expect(cleared.status).toBe("ok");
      }),
    );
  });

  it.live("is held by an agent error and does not count a skipped batch as triaged", () => {
    const answer = labelling({});
    const claude = new FakeAgent("claude", (turn, n) =>
      isTriage(turn.text) && turn.text.includes("Broken on arrival")
        ? Stream.fail(new AgentProviderError({ reason: "protocol", message: "Claude stopped" }))
        : answer(turn, n),
    );
    return withAutomation(
      claude,
      (client, fake) =>
        Effect.gen(function* () {
          yield* switchOn(client, { autoTriage: true });
          yield* arrive(client, fake, "Broken on arrival");
          const held = yield* waitFor(client, (health) => health.automation.state._tag === "held");
          expect(held.automation.state).toEqual({ _tag: "held", hold: { _tag: "agentError" } });
          expect(held.status).toBe("degraded");
          yield* eventually(
            Effect.sync(() => (triageTurns(claude).length >= 3 ? true : undefined)),
          );
          const skipped = yield* waitFor(
            client,
            (health) => health.automation.state._tag === "idle",
          );
          expect(skipped.automation.lastTriageAt).toBeNull();

          yield* arrive(client, fake, "Lunch on Friday?");
          yield* waitFor(client, (health) => health.automation.lastTriageAt !== null);
        }),
      undefined,
      { automationRecheck: "500 millis" },
    );
  });
});

const idsOf = (turn: { readonly text: string } | undefined) =>
  turn === undefined
    ? []
    : (
        JSON.parse(
          turn.text.slice(turn.text.indexOf("<emails>") + 8, turn.text.indexOf("</emails>")),
        ) as ReadonlyArray<{ readonly id: MessageId }>
      ).map((email) => email.id);

const withSecondAccount = (client: Client) =>
  Effect.gen(function* () {
    yield* client["accounts.addImap"]({
      ...input,
      email: "jane.doe@example.com",
      displayName: "Work",
    });
    yield* eventually(
      client["messages.list"]({ scope: { _tag: "allInboxes" }, limit: 50 }).pipe(
        Effect.map((result) => (result.messages.length === 2 ? true : undefined)),
      ),
    );
  });

const accountOf = (turn: { readonly text: string } | undefined) =>
  Effect.gen(function* () {
    const store = yield* MailStore;
    const [message] = yield* store.getMessages(idsOf(turn).slice(0, 1));
    return message?.summary.accountId;
  });

describe("automation per account", () => {
  it.live(
    "starts the second account's check after the current turn of the first, one turn at a time",
    () => {
      const release = Deferred.makeUnsafe<void>();
      const answer = labelling({});
      let active = 0;
      let most = 0;
      const claude = new FakeAgent("claude", (turn, n) => {
        if (!isTriage(turn.text)) return answer(turn, n);
        const first = triageTurns(claude).length === 1;
        return Stream.unwrap(
          Effect.gen(function* () {
            active++;
            most = Math.max(most, active);
            yield* first ? Deferred.await(release) : Effect.sleep("20 millis");
            return answer(turn, n).pipe(
              Stream.ensuring(
                Effect.sync(() => {
                  active--;
                }),
              ),
            );
          }),
        );
      });
      const mail = Array.from({ length: 45 }, (_, index) => `Mail ${index + 1}`);
      return withAutomation(claude, (client, fake) =>
        Effect.gen(function* () {
          const automation = yield* MailAutomation;
          yield* withSecondAccount(client);
          yield* switchOn(client, { autoTriage: true });
          mail.forEach((subject) =>
            fake.deliver("INBOX", subject, { from: jane, date: new Date() }),
          );
          fake.signal();
          yield* eventually(
            Effect.sync(() => (triageTurns(claude).length === 1 ? true : undefined)),
          );
          yield* eventually(
            SubscriptionRef.get(automation.report).pipe(
              Effect.map((report) => (report.working === 2 ? true : undefined)),
            ),
          );
          yield* Effect.sleep("100 millis");
          yield* Deferred.succeed(release, undefined);
          yield* eventually(
            Effect.sync(() => (triageTurns(claude).length >= 4 ? true : undefined)),
          );
          yield* settle;

          const turns = triageTurns(claude);
          const accounts = yield* Effect.forEach(turns, accountOf);
          expect(turns).toHaveLength(4);
          expect(accounts[1]).not.toBe(accounts[0]);
          expect(accounts[2]).toBe(accounts[0]);
          expect(accounts[3]).toBe(accounts[1]);
          expect(turns.map((turn) => idsOf(turn).length)).toEqual([40, 40, 5, 5]);
          expect(most).toBe(1);
          expect((yield* SubscriptionRef.get(automation.report)).working).toBe(0);
        }),
      );
    },
    20_000,
  );

  it.live(
    "triages only later mail of both accounts when it is turned on during their checks",
    () => {
      const claude = new FakeAgent("claude", labelling({}));
      return withAutomation(claude, (client, fake) =>
        Effect.gen(function* () {
          yield* withSecondAccount(client);
          fake.deliver("INBOX", "While it was off", { from: jane, date: new Date() });
          fake.signal();
          yield* switchOn(client, { autoTriage: true });
          yield* settle;
          expect(claude.turns).toHaveLength(0);

          fake.deliver("INBOX", "Lunch on Friday?", { from: jane, date: new Date() });
          fake.signal();
          yield* eventually(
            Effect.sync(() => (triageTurns(claude).length === 2 ? true : undefined)),
          );
          yield* settle;
          const turns = triageTurns(claude);
          expect(turns.map(subjectsOf)).toEqual([["Lunch on Friday?"], ["Lunch on Friday?"]]);
          const accounts = yield* Effect.forEach(turns, accountOf);
          expect(accounts[0]).not.toBe(accounts[1]);
        }),
      );
    },
  );
});
