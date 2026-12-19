import { it } from "@effect/vitest";
import {
  destinationForCategory,
  type AppNotification,
  type MessageListScope,
} from "@kinglet/contracts";
import { Effect, type Scope, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { holdBack, releaseHeld } from "./support/delivery.ts";
import { FakeAgent, reply } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import {
  eventually,
  inboxScope,
  input,
  makeClient,
  subjects,
  type Client,
} from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const jane = { name: "Jane Doe", address: "jane.doe@example.com" };
const news = { name: "Weekly News", address: "news@example.org" };
const orders = { name: "Example Shop", address: "orders@example.com" };
const alerts = { name: "Example Alerts", address: "alerts@example.net" };
const sales = { name: "Acme Sales", address: "sales@example.org" };

const imbox: MessageListScope = { _tag: "allInboxes" };
const feed: MessageListScope = { _tag: "destination", destination: "feed" };
const paperTrail: MessageListScope = { _tag: "destination", destination: "paperTrail" };

const sorted = (list: ReadonlyArray<string>) => [...list].toSorted();

const waitFor = (client: Client, scope: MessageListScope, expected: Array<string>) =>
  eventually(
    subjects(client, scope).pipe(
      Effect.map((list) =>
        JSON.stringify(sorted(list)) === JSON.stringify(sorted(expected)) ? list : undefined,
      ),
    ),
  );

const withApp = <A, E>(
  fake: FakeMailServer,
  body: (
    client: Client,
    inbox: MessageListScope,
  ) => Effect.Effect<A, E, Scope.Scope | SqlClient.SqlClient>,
  agents: ReadonlyArray<FakeAgent> = [],
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client["accounts.addImap"](input);
    const inbox = yield* inboxScope(client);
    const initial = fake.folders.get("INBOX")?.messages.length ?? 0;
    yield* eventually(
      subjects(client, inbox).pipe(
        Effect.map((list) => (list.length === initial ? list : undefined)),
      ),
    );
    return yield* body(client, inbox);
  }).pipe(
    Effect.scoped,
    Effect.provide(makeTestApp({ fake, agents: agents.map((agent) => agent.adapter) })),
  );

describe("destinationForCategory", () => {
  it("maps categories to destinations", () => {
    expect(destinationForCategory("person")).toBe("imbox");
    expect(destinationForCategory("newsletter")).toBe("feed");
    expect(destinationForCategory("transactional")).toBe("paperTrail");
    expect(destinationForCategory("notification")).toBe("paperTrail");
    expect(destinationForCategory("outreach")).toBeNull();
  });
});

describe("sender destinations", () => {
  it.live("puts every sender in the Inbox until moved, for past and future mail", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    fake.deliver("INBOX", "This week", { from: news });
    fake.deliver("INBOX", "Last week", { from: news, flags: { seen: true } });
    return withApp(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* waitFor(client, imbox, ["Dinner plans", "This week", "Last week"]);
        expect(yield* subjects(client, feed)).toEqual([]);
        const before = yield* client["senders.summary"]();
        expect(before.imbox).toEqual({ senders: 2, unread: 2 });
        expect(before.feed).toEqual({ senders: 0, unread: 0 });

        yield* client["senders.setDestination"]({
          addresses: ["News@Example.org"],
          destination: "feed",
        });
        yield* waitFor(client, imbox, ["Dinner plans"]);
        yield* waitFor(client, feed, ["This week", "Last week"]);
        yield* waitFor(client, inbox, ["Dinner plans", "This week", "Last week"]);
        const after = yield* client["senders.summary"]();
        expect(after.imbox).toEqual({ senders: 1, unread: 1 });
        expect(after.feed).toEqual({ senders: 1, unread: 1 });

        fake.deliver("INBOX", "Next week", { from: { ...news, address: "NEWS@example.org" } });
        fake.signal();
        yield* waitFor(client, feed, ["This week", "Last week", "Next week"]);
        expect(yield* subjects(client, imbox)).toEqual(["Dinner plans"]);

        const listed = yield* client["senders.list"]({ destination: "feed", limit: 10 });
        expect(listed.total).toBe(1);
        expect(listed.senders[0]).toMatchObject({
          address: news.address,
          name: "Weekly News",
          destination: "feed",
          destinationChosen: true,
          decision: null,
          messageCount: 3,
          unread: 2,
        });
        const search = yield* client["senders.list"]({ query: "jane", limit: 10 });
        expect(search.senders.map((sender) => [sender.address, sender.destination])).toEqual([
          [jane.address, "imbox"],
        ]);
        const byName = yield* client["senders.list"]({ query: "weekly", limit: 10 });
        expect(byName.senders.map((sender) => sender.address)).toEqual([news.address]);
        expect((yield* client["senders.list"]({ query: "name", limit: 10 })).senders).toEqual([]);

        yield* client["senders.setDestination"]({
          addresses: [news.address],
          destination: "imbox",
        });
        yield* waitFor(client, imbox, ["Dinner plans", "This week", "Last week", "Next week"]);
        expect(fake.folders.get("INBOX")?.messages).toHaveLength(4);
      }),
    );
  });

  it.live("bundles Paper Trail mail per sender", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Order 1", { from: orders, flags: { seen: true } });
    fake.deliver("INBOX", "Login alert", { from: alerts });
    fake.deliver("INBOX", "Order 2", { from: orders });
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["senders.setDestination"]({
          addresses: [orders.address, alerts.address],
          destination: "paperTrail",
        });
        yield* waitFor(client, paperTrail, ["Order 1", "Login alert", "Order 2"]);
        const bundles = yield* client["senders.bundles"]({ destination: "paperTrail" });
        expect(
          bundles.map((bundle) => [
            bundle.address,
            bundle.name,
            bundle.count,
            bundle.unread,
            bundle.latestSubject,
          ]),
        ).toEqual([
          [orders.address, "Example Shop", 2, 1, "Order 2"],
          [alerts.address, "Example Alerts", 1, 1, "Login alert"],
        ]);
        expect(yield* subjects(client, { _tag: "sender", address: "Orders@Example.com" })).toEqual([
          "Order 2",
          "Order 1",
        ]);
        expect(yield* client["senders.bundles"]({ destination: "feed" })).toEqual([]);
        expect((yield* client["senders.summary"]()).paperTrail).toEqual({ senders: 2, unread: 2 });
      }),
    );
  });

  it.live("marks all Feed mail read without touching the Inbox", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    fake.deliver("INBOX", "This week", { from: news });
    fake.deliver("INBOX", "Last week", { from: news });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["senders.setDestination"]({
          addresses: [news.address],
          destination: "feed",
        });
        yield* client["messages.markAllRead"]({ scope: feed });
        const summary = yield* client["senders.summary"]();
        expect(summary.feed.unread).toBe(0);
        expect(summary.imbox.unread).toBe(1);
        const remote = fake.folders.get("INBOX")?.messages ?? [];
        expect(
          remote.filter((message) => message.header.flags.seen).map((m) => m.header.subject),
        ).toEqual(["This week", "Last week"]);
      }),
    );
  });

  it.live(
    "keeps unreleased mail out of The Feed, senders, bundles, counts and Mark all as read",
    () => {
      const fake = new FakeMailServer();
      fake.deliver("INBOX", "Dinner plans", { from: jane });
      fake.deliver("INBOX", "Last week", { from: news });
      fake.deliver("INBOX", "This week", { from: news });
      fake.deliver("INBOX", "Order 1", { from: orders });
      fake.deliver("INBOX", "Order 2", { from: orders });
      return withApp(fake, (client) =>
        Effect.gen(function* () {
          yield* client["senders.setDestination"]({
            addresses: [news.address],
            destination: "feed",
          });
          yield* client["senders.setDestination"]({
            addresses: [orders.address],
            destination: "paperTrail",
          });
          const all = yield* waitFor(client, feed, ["Last week", "This week"]);
          expect(all).toHaveLength(2);
          const listed = (yield* client["messages.list"]({ scope: feed, limit: 50 })).messages;
          const trail = (yield* client["messages.list"]({ scope: paperTrail, limit: 50 })).messages;
          const thisWeek = listed.find((message) => message.subject === "This week");
          const order = trail.find((message) => message.subject === "Order 2");
          if (thisWeek === undefined || order === undefined) throw new Error("missing mail");
          yield* holdBack([thisWeek.id, order.id]);

          const shownFeed = yield* client["messages.list"]({ scope: feed, limit: 50 });
          expect(shownFeed.messages.map((message) => message.subject)).toEqual(["Last week"]);
          expect(shownFeed.pending?.count).toBe(1);
          const sender = { _tag: "sender", address: news.address } as const;
          expect(yield* subjects(client, sender)).toEqual(["Last week"]);
          const senderList = yield* client["messages.list"]({ scope: sender, limit: 50 });
          expect(senderList.pending?.count).toBe(1);
          expect(
            (yield* client["messages.list"]({ scope: sender, limit: 50, pending: "show" })).messages
              .length,
          ).toBe(2);

          const bundles = yield* client["senders.bundles"]({ destination: "paperTrail" });
          expect(
            bundles.map((bundle) => [bundle.count, bundle.unread, bundle.latestSubject]),
          ).toEqual([[1, 1, "Order 1"]]);
          const shown = yield* client["senders.bundles"]({
            destination: "paperTrail",
            pending: "show",
          });
          expect(shown.map((bundle) => [bundle.count, bundle.unread])).toEqual([[2, 2]]);
          const summary = yield* client["senders.summary"]();
          expect([summary.feed.unread, summary.paperTrail.unread, summary.imbox.unread]).toEqual([
            1, 1, 1,
          ]);

          yield* client["messages.markAllRead"]({ scope: feed });
          yield* client["messages.markAllRead"]({ scope: paperTrail });
          const seen = (fake.folders.get("INBOX")?.messages ?? [])
            .filter((message) => message.header.flags.seen)
            .map((message) => message.header.subject);
          expect(seen.toSorted()).toEqual(["Last week", "Order 1"]);

          yield* releaseHeld([thisWeek.id, order.id]);
          expect((yield* client["senders.summary"]()).feed.unread).toBe(1);
          expect((yield* subjects(client, feed)).toSorted()).toEqual(["Last week", "This week"]);
        }),
      );
    },
  );

  it.live("allows a pending sender straight to a destination", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    return withApp(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        yield* eventually(
          client["screener.summary"]().pipe(
            Effect.map((summary) => (summary.grandfathered > 0 ? summary : undefined)),
          ),
        );
        fake.deliver("INBOX", "This week", { from: news });
        fake.deliver("INBOX", "Your receipt", { from: orders });
        fake.signal();
        yield* eventually(
          client["screener.senders"]({ decision: "pending" }).pipe(
            Effect.map((list) => (list.length === 2 ? list : undefined)),
          ),
        );
        expect(yield* subjects(client, feed)).toEqual([]);

        yield* client["screener.decide"]({
          addresses: [news.address],
          decision: "allowed",
          destination: "feed",
        });
        yield* client["screener.decide"]({
          addresses: [orders.address],
          decision: "allowed",
          destination: "paperTrail",
        });
        yield* waitFor(client, feed, ["This week"]);
        yield* waitFor(client, paperTrail, ["Your receipt"]);
        yield* waitFor(client, imbox, ["Dinner plans"]);
        yield* waitFor(client, inbox, ["Dinner plans", "This week", "Your receipt"]);
        const [entry] = (yield* client["senders.list"]({ query: "news", limit: 5 })).senders;
        expect(entry).toMatchObject({ decision: "allowed", destination: "feed" });

        yield* client["screener.decide"]({
          addresses: [sales.address],
          decision: "denied",
          destination: "feed",
        });
        const [denied] = (yield* client["senders.list"]({ query: "sales", limit: 5 })).senders;
        expect(denied).toMatchObject({ decision: "denied", destination: "imbox" });
      }),
    );
  });

  it.live("keeps a destination chosen while the Screener was off when it is turned on", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    fake.deliver("INBOX", "This week", { from: news });
    return withApp(fake, (client) =>
      Effect.gen(function* () {
        yield* client["senders.setDestination"]({
          addresses: [news.address, sales.address],
          destination: "feed",
        });
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        yield* eventually(
          client["screener.summary"]().pipe(
            Effect.map((summary) => (summary.grandfathered === 2 ? summary : undefined)),
          ),
        );
        yield* waitFor(client, feed, ["This week"]);
        fake.deliver("INBOX", "Grow your pipeline", { from: sales });
        fake.signal();
        const pending = yield* eventually(
          client["screener.senders"]({ decision: "pending" }).pipe(
            Effect.map((list) => (list.length === 1 ? list : undefined)),
          ),
        );
        expect(pending[0]?.address).toBe(sales.address);
        expect(yield* subjects(client, feed)).toEqual(["This week"]);
      }),
    );
  });

  it.live("notifies only about Inbox senders and triages only Inbox mail", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane, flags: { seen: true } });
    const agent = new FakeAgent("claude", (turn) => {
      const sent = [...turn.text.matchAll(/"id": "([^"]+)"/g)].map((match) => match[1]);
      return reply(
        "s",
        JSON.stringify(sent.map((id) => ({ id, category: "reply", reason: "Because" }))),
      )(turn, 1);
    });
    return withApp(
      fake,
      (client) =>
        Effect.gen(function* () {
          const received: Array<AppNotification> = [];
          yield* client["notifications.events"]().pipe(
            Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
            Effect.forkScoped,
          );
          yield* client["triage.run"]({ provider: "claude" });
          yield* client["senders.setDestination"]({
            addresses: [news.address],
            destination: "feed",
          });
          yield* client["senders.setDestination"]({
            addresses: [orders.address],
            destination: "paperTrail",
          });
          fake.deliver("INBOX", "This week", { from: news });
          fake.deliver("INBOX", "Your receipt", { from: orders });
          fake.deliver("INBOX", "Lunch?", { from: jane });
          fake.signal();
          const notified = () =>
            received.flatMap((notification) =>
              notification._tag === "NewMail"
                ? notification.messages.map((message) => message.subject)
                : [],
            );
          yield* eventually(Effect.sync(() => (notified().length > 0 ? true : undefined)));
          yield* Effect.sleep("200 millis");
          expect(notified()).toEqual(["Lunch?"]);

          const before = agent.turns.length;
          const result = yield* client["triage.run"]({ provider: "claude" });
          expect(result).toEqual({ triaged: 1, remaining: 0 });
          const prompt = agent.turns[before]?.text ?? "";
          expect(prompt).toContain("Lunch?");
          expect(prompt).not.toContain("This week");
          expect(prompt).not.toContain("Your receipt");
          expect(yield* client["triage.run"]({ provider: "claude" })).toEqual({
            triaged: 0,
            remaining: 0,
          });
          expect(agent.turns).toHaveLength(before + 1);
        }),
      [agent],
    );
  });

  it.live("suggests destinations for existing senders without applying them", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    fake.deliver("INBOX", "This week", { from: news });
    fake.deliver("INBOX", "Your receipt", { from: orders });
    fake.deliver("INBOX", "Login alert", { from: alerts });
    const agent = new FakeAgent(
      "claude",
      reply(
        "s",
        JSON.stringify([
          { address: jane.address, category: "person", reason: "Writes personally" },
          { address: news.address, category: "newsletter", reason: "Weekly digest" },
          { address: orders.address, category: "transactional", reason: "Order receipts" },
        ]),
      ),
    );
    return withApp(
      fake,
      (client) =>
        Effect.gen(function* () {
          yield* client["senders.setDestination"]({
            addresses: [alerts.address],
            destination: "paperTrail",
          });
          expect((yield* client["senders.summary"]()).unsuggested).toBe(3);
          const result = yield* client["senders.suggest"]({ provider: "claude" });
          expect(result).toEqual({ suggested: 3, remaining: 0 });
          expect(agent.turns[0]?.text).not.toContain(alerts.address);
          expect(agent.turns[0]?.text).toContain("This week");

          const summary = yield* client["senders.summary"]();
          expect(summary.proposals).toBe(2);
          expect(summary.unsuggested).toBe(0);
          yield* waitFor(client, imbox, ["Dinner plans", "This week", "Your receipt"]);
          const listed = yield* client["senders.list"]({ limit: 10 });
          expect(
            listed.senders
              .map((sender) => [
                sender.address,
                sender.destination,
                sender.suggestion?.category ?? null,
                sender.decision,
              ])
              .toSorted(),
          ).toEqual(
            [
              [alerts.address, "paperTrail", null, null],
              [jane.address, "imbox", "person", null],
              [news.address, "imbox", "newsletter", null],
              [orders.address, "imbox", "transactional", null],
            ].toSorted(),
          );
          expect(yield* client["senders.suggest"]({ provider: "claude" })).toEqual({
            suggested: 0,
            remaining: 0,
          });
          expect(agent.turns).toHaveLength(1);

          const proposals = yield* client["senders.list"]({ proposals: true, limit: 10 });
          expect(proposals.senders.map((sender) => sender.address).toSorted()).toEqual([
            news.address,
            orders.address,
          ]);
          expect(yield* client["senders.applySuggestions"]()).toBe(2);
          yield* waitFor(client, imbox, ["Dinner plans"]);
          yield* waitFor(client, feed, ["This week"]);
          yield* waitFor(client, paperTrail, ["Your receipt", "Login alert"]);
          expect((yield* client["senders.summary"]()).proposals).toBe(0);
        }),
      [agent],
    );
  });

  it.live("rejects a destination without a usable address", () =>
    withApp(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          client["senders.setDestination"]({ addresses: [" "], destination: "feed" }),
        );
        expect(error.reason).toBe("invalidAddress");
      }),
    ),
  );
});
