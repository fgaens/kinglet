import { it } from "@effect/vitest";
import type {
  AppNotification,
  MessageId,
  NewMailItem,
  NewMailPolicy,
  SenderDestination,
  SenderNotify,
  TriageCategory,
} from "@kinglet/contracts";
import { Effect, Stream } from "effect";
import { describe, expect } from "vitest";
import type { RuntimeEvent } from "../src/agents/AgentProvider.ts";
import { MailTriage } from "../src/agents/MailTriage.ts";
import {
  newMailVerdict,
  smartVerdict,
  type NewMailVerdict,
} from "../src/notifications/newMailPolicy.ts";
import { FakeAgent, reply, type Script } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp, type TestAppOptions } from "./support/testApp.ts";

const policies: ReadonlyArray<NewMailPolicy> = ["imbox", "selected", "smart"];
const preferences: ReadonlyArray<SenderNotify> = ["default", "always", "never"];
const destinations: ReadonlyArray<SenderDestination> = ["imbox", "feed", "paperTrail"];
const flags = [false, true];

const baseline: Record<
  NewMailPolicy,
  Record<SenderNotify, Record<SenderDestination, NewMailVerdict>>
> = {
  imbox: {
    default: { imbox: "notify", feed: "skip", paperTrail: "skip" },
    always: { imbox: "notify", feed: "notify", paperTrail: "notify" },
    never: { imbox: "skip", feed: "skip", paperTrail: "skip" },
  },
  selected: {
    default: { imbox: "skip", feed: "skip", paperTrail: "skip" },
    always: { imbox: "notify", feed: "notify", paperTrail: "notify" },
    never: { imbox: "skip", feed: "skip", paperTrail: "skip" },
  },
  smart: {
    default: { imbox: "triage", feed: "skip", paperTrail: "skip" },
    always: { imbox: "notify", feed: "notify", paperTrail: "notify" },
    never: { imbox: "skip", feed: "skip", paperTrail: "skip" },
  },
};

describe("new mail policy", () => {
  it("covers every policy, preference, destination, screener state, mute and watch", () => {
    let cases = 0;
    for (const policy of policies)
      for (const preference of preferences)
        for (const destination of destinations)
          for (const screenedOut of flags)
            for (const muted of flags)
              for (const watched of flags) {
                const verdict = newMailVerdict(policy, {
                  destination,
                  preference,
                  screenedOut,
                  muted,
                  watched,
                });
                const expected =
                  muted || screenedOut
                    ? "skip"
                    : watched
                      ? "notify"
                      : baseline[policy][preference][destination];
                expect({
                  policy,
                  preference,
                  destination,
                  screenedOut,
                  muted,
                  watched,
                  verdict,
                }).toEqual({
                  policy,
                  preference,
                  destination,
                  screenedOut,
                  muted,
                  watched,
                  verdict: expected,
                });
                cases++;
              }
    expect(cases).toBe(216);
  });

  it("notifies smart mail that needs attention or has no label", () => {
    const categories: ReadonlyArray<TriageCategory | undefined> = [
      "reply",
      "action",
      "read",
      "updates",
      "promotions",
      undefined,
    ];
    expect(categories.map(smartVerdict)).toEqual([
      "notify",
      "notify",
      "skip",
      "skip",
      "skip",
      "notify",
    ]);
  });
});

const collect = (client: Client) =>
  Effect.gen(function* () {
    const received: Array<AppNotification> = [];
    yield* client["notifications.events"]().pipe(
      Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
      Effect.forkScoped,
    );
    yield* Effect.sleep("100 millis");
    return received;
  });

const mailBatches = (received: ReadonlyArray<AppNotification>) =>
  received.flatMap((notification) =>
    notification._tag === "NewMail" ? [notification.messages] : [],
  );

const mailItems = (received: ReadonlyArray<AppNotification>): ReadonlyArray<NewMailItem> =>
  mailBatches(received).flat();

const mailSubjects = (received: ReadonlyArray<AppNotification>) =>
  mailItems(received).map((item) => item.subject);

const waitFor = (received: ReadonlyArray<AppNotification>, subject: string) =>
  eventually(Effect.sync(() => (mailSubjects(received).includes(subject) ? true : undefined))).pipe(
    Effect.andThen(Effect.sleep("300 millis")),
  );

const jane = { name: "Jane Doe", address: "jane@example.com" };
const john = { name: "John Doe", address: "john@example.com" };
const news = { name: "Weekly News", address: "news@example.org" };
const shop = { name: "Example Shop", address: "shop@example.com" };

const withNotifications = <A, E>(
  setup: (fake: FakeMailServer) => number,
  options: Omit<TestAppOptions, "fake">,
  body: (
    client: Client,
    fake: FakeMailServer,
    received: Array<AppNotification>,
  ) => Effect.Effect<A, E, MailTriage>,
) => {
  const fake = new FakeMailServer();
  const existing = setup(fake);
  return Effect.gen(function* () {
    const client = yield* makeClient;
    const received = yield* collect(client);
    yield* client["accounts.addImap"](input);
    const scope = yield* inboxScope(client);
    yield* eventually(
      client["messages.list"]({ scope, limit: 50 }).pipe(
        Effect.map((result) => (result.messages.length === existing ? true : undefined)),
      ),
    );
    return yield* body(client, fake, received);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ ...options, fake })));
};

const emailsOf = (text: string) => {
  const start = text.indexOf("<emails>");
  const end = text.indexOf("</emails>");
  return JSON.parse(text.slice(start + "<emails>".length, end)) as ReadonlyArray<{
    readonly id: string;
    readonly subject: string;
  }>;
};

const labelBySubject =
  (labels: Record<string, { category: TriageCategory; reason: string }>): Script =>
  (turn) =>
    reply(
      "s",
      JSON.stringify(
        emailsOf(turn.text).flatMap((email) => {
          const label = labels[email.subject];
          return label === undefined ? [] : [{ id: email.id, ...label }];
        }),
      ),
    )(turn, 1);

const seeded = (fake: FakeMailServer) => {
  fake.deliver("INBOX", "Welcome", { from: john, flags: { seen: true } });
  return 1;
};

const holdTurn: Script = () =>
  Stream.concat(
    Stream.make<[RuntimeEvent]>({ _tag: "SessionStarted", sessionId: "s1" }),
    Stream.never,
  );

describe("sender preferences and watched conversations", () => {
  it.live("follows always and never under the imbox policy, but not past the Screener", () =>
    withNotifications(
      (fake) => {
        fake.deliver("INBOX", "Older news", { from: news });
        fake.deliver("INBOX", "Older note", { from: jane, flags: { seen: true } });
        return 2;
      },
      {},
      (client, fake, received) =>
        Effect.gen(function* () {
          yield* client["senders.setDestination"]({
            addresses: [news.address],
            destination: "feed",
          });
          yield* client["senders.setNotify"]({ addresses: [news.address], notify: "always" });
          yield* client["senders.setNotify"]({ addresses: ["Jane@Example.com"], notify: "never" });
          yield* client["senders.setNotify"]({ addresses: [shop.address], notify: "always" });
          yield* client["settings.update"]({ patch: { screener: { enabled: true } } });

          fake.deliver("INBOX", "This week", { from: news });
          fake.deliver("INBOX", "Lunch?", { from: jane });
          fake.deliver("INBOX", "Big sale", { from: shop });
          fake.deliver("INBOX", "Hello", { from: john });
          fake.signal();
          yield* waitFor(received, "This week");
          expect(mailSubjects(received)).toEqual(["This week"]);

          yield* client["settings.update"]({ patch: { screener: { enabled: false } } });
          yield* client["senders.setNotify"]({ addresses: [jane.address], notify: "default" });
          fake.deliver("INBOX", "Lunch again?", { from: jane });
          fake.signal();
          yield* waitFor(received, "Lunch again?");
          expect(mailSubjects(received)).toEqual(["This week", "Lunch again?"]);
          expect(mailItems(received).every((item) => item.reason === null)).toBe(true);
        }),
    ),
  );

  it.live(
    "notifies watched conversations under the selected policy until unwatched",
    () =>
      withNotifications(
        (fake) => {
          fake.deliver("INBOX", "Offsite plans", { from: jane });
          return 1;
        },
        {},
        (client, fake, received) =>
          Effect.gen(function* () {
            yield* client["settings.update"]({ patch: { notifications: { newMail: "selected" } } });
            yield* client["senders.setNotify"]({ addresses: [john.address], notify: "never" });
            yield* client["senders.setNotify"]({ addresses: [news.address], notify: "always" });
            const scope = yield* inboxScope(client);
            const [root] = (yield* client["messages.list"]({ scope, limit: 10 })).messages;
            const watched = yield* client["conversations.watch"]({ messageId: root!.id });
            expect(watched.subject).toBe("Offsite plans");
            expect(watched.messageIds).toEqual([root!.id]);

            const replyUid = fake.deliver("INBOX", "Re: Offsite plans", {
              from: john,
              inReplyTo: "<1@example.com>",
            });
            fake.deliver("INBOX", "Unrelated", { from: jane });
            fake.deliver("INBOX", "This week", { from: news });
            fake.signal();
            yield* waitFor(received, "Re: Offsite plans");
            expect(mailSubjects(received).toSorted()).toEqual(["Re: Offsite plans", "This week"]);

            fake.deliver("INBOX", "Re: Re: Offsite plans", {
              from: jane,
              inReplyTo: `<${replyUid}@example.com>`,
            });
            fake.signal();
            yield* waitFor(received, "Re: Re: Offsite plans");
            const listed = yield* client["conversations.watched"]();
            expect(listed.map((entry) => entry.messageIds.length)).toEqual([3]);

            yield* client["conversations.unwatch"]({ id: watched.id });
            expect(yield* client["conversations.watched"]()).toEqual([]);
            fake.deliver("INBOX", "Re: Offsite plans, final", {
              from: jane,
              inReplyTo: "<1@example.com>",
            });
            fake.deliver("INBOX", "Next week", { from: news });
            fake.signal();
            yield* waitFor(received, "Next week");
            expect(mailSubjects(received)).not.toContain("Re: Offsite plans, final");
          }),
      ),
    20_000,
  );

  it.live("lets mute win over a watched conversation", () =>
    withNotifications(
      (fake) => {
        fake.deliver("INBOX", "Offsite plans", { from: jane });
        return 1;
      },
      {},
      (client, fake, received) =>
        Effect.gen(function* () {
          const scope = yield* inboxScope(client);
          const [root] = (yield* client["messages.list"]({ scope, limit: 10 })).messages;
          yield* client["conversations.watch"]({ messageId: root!.id });
          yield* client["conversations.mute"]({ messageId: root!.id });
          fake.deliver("INBOX", "Re: Offsite plans", { from: jane, inReplyTo: "<1@example.com>" });
          fake.deliver("INBOX", "Marker", { from: john });
          fake.signal();
          yield* waitFor(received, "Marker");
          expect(mailSubjects(received)).toEqual(["Marker"]);
        }),
    ),
  );
});

describe("smart new mail notifications", () => {
  const smart = { patch: { notifications: { newMail: "smart" as const } } };

  it.live("notifies mail that needs attention with its reason and stores the labels", () => {
    const agent = new FakeAgent(
      "claude",
      labelBySubject({
        Lunch: { category: "reply", reason: "Asks when you are free" },
        "Big sale": { category: "promotions", reason: "Discount offer" },
      }),
    );
    return withNotifications(seeded, { agents: [agent.adapter] }, (client, fake, received) =>
      Effect.gen(function* () {
        yield* client["settings.update"](smart);
        yield* client["senders.setDestination"]({
          addresses: [news.address],
          destination: "feed",
        });
        yield* client["senders.setNotify"]({ addresses: [news.address], notify: "always" });
        fake.deliver("INBOX", "Lunch", { from: jane });
        fake.deliver("INBOX", "Big sale", { from: shop });
        fake.deliver("INBOX", "This week", { from: news });
        fake.signal();
        yield* waitFor(received, "Lunch");
        expect(mailBatches(received).map((batch) => batch.map((item) => item.subject))).toEqual([
          ["This week"],
          ["Lunch"],
        ]);
        expect(mailItems(received).find((item) => item.subject === "Lunch")?.reason).toBe(
          "Asks when you are free",
        );
        expect(agent.turns).toHaveLength(1);
        expect(
          emailsOf(agent.turns[0]!.text)
            .map((email) => email.subject)
            .toSorted(),
        ).toEqual(["Big sale", "Lunch"]);
        const labels = yield* client["triage.list"]();
        expect(labels.map((label) => label.category).toSorted()).toEqual(["promotions", "reply"]);
      }),
    );
  });

  it.live("falls back to the imbox rule when the agent is too slow", () => {
    const agent = new FakeAgent("claude", holdTurn);
    return withNotifications(
      seeded,
      { agents: [agent.adapter], smartTimeout: "300 millis" },
      (client, fake, received) =>
        Effect.gen(function* () {
          yield* client["settings.update"](smart);
          fake.deliver("INBOX", "Lunch", { from: jane });
          fake.signal();
          yield* waitFor(received, "Lunch");
          expect(mailItems(received)).toMatchObject([{ subject: "Lunch", reason: null }]);
          expect(agent.turns).toHaveLength(1);
        }),
    );
  });

  it.live("falls back when triage gives no usable labels", () => {
    const agent = new FakeAgent("claude", reply("s", "I cannot sort these."));
    return withNotifications(seeded, { agents: [agent.adapter] }, (client, fake, received) =>
      Effect.gen(function* () {
        yield* client["settings.update"](smart);
        fake.deliver("INBOX", "Lunch", { from: jane });
        fake.signal();
        yield* waitFor(received, "Lunch");
        expect(mailItems(received)).toMatchObject([{ subject: "Lunch", reason: null }]);
        expect(yield* client["triage.list"]()).toEqual([]);
      }),
    );
  });

  it.live("falls back when no agent is available", () => {
    const agent = new FakeAgent("claude", holdTurn);
    agent.authenticated = false;
    return withNotifications(seeded, { agents: [agent.adapter] }, (client, fake, received) =>
      Effect.gen(function* () {
        yield* client["settings.update"](smart);
        fake.deliver("INBOX", "Lunch", { from: jane });
        fake.signal();
        yield* waitFor(received, "Lunch");
        expect(mailItems(received)).toMatchObject([{ subject: "Lunch", reason: null }]);
        expect(agent.turns).toHaveLength(0);
      }),
    );
  });

  it.live("reuses stored labels instead of triaging again", () => {
    const agent = new FakeAgent(
      "claude",
      labelBySubject({
        Lunch: { category: "reply", reason: "Asks when you are free" },
        Receipt: { category: "updates", reason: "Order receipt" },
      }),
    );
    return withNotifications(
      (fake) => {
        fake.deliver("INBOX", "Lunch", { from: jane });
        fake.deliver("INBOX", "Receipt", { from: shop });
        return 2;
      },
      { agents: [agent.adapter] },
      (client) =>
        Effect.gen(function* () {
          yield* client["triage.run"]({ provider: "claude" });
          expect(agent.turns).toHaveLength(1);
          const scope = yield* inboxScope(client);
          const ids = (yield* client["messages.list"]({ scope, limit: 10 })).messages.map(
            (message) => message.id,
          );
          const triage = yield* MailTriage;
          const labels = yield* triage.labelsFor(ids as ReadonlyArray<MessageId>);
          expect([...labels.values()].map((label) => label.category).toSorted()).toEqual([
            "reply",
            "updates",
          ]);
          expect(agent.turns).toHaveLength(1);
        }),
    );
  });
});

describe("assistant notification types", () => {
  it.live("leaves out switched-off types", () => {
    const claude = new FakeAgent("claude", reply("s", "Hi"));
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const received = yield* collect(client);
      yield* client["settings.update"]({
        patch: { notifications: { assistant: { finished: false } } },
      });
      const thread = yield* client["threads.create"]({
        provider: "claude",
        mode: "approval-required",
        contextMessageId: null,
        text: "Summarize unread",
      });
      yield* eventually(
        client["threads.get"]({ threadId: thread.id }).pipe(
          Effect.map((detail) => (detail.thread.usage.turns === 1 ? true : undefined)),
          Effect.orDie,
        ),
      );
      yield* Effect.sleep("200 millis");
      expect(received.filter((entry) => entry._tag === "ThreadAttention")).toEqual([]);

      yield* client["settings.update"]({
        patch: { notifications: { assistant: { finished: true } } },
      });
      yield* client["threads.send"]({ threadId: thread.id, text: "And the read ones?" });
      const attention = yield* eventually(
        Effect.sync(() => received.find((entry) => entry._tag === "ThreadAttention")),
      );
      expect(attention).toMatchObject({ reason: "finished", threadId: thread.id });
    }).pipe(
      Effect.scoped,
      Effect.provide(makeTestApp({ fake: new FakeMailServer(), agents: [claude.adapter] })),
    );
  });
});
