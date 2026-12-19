import { it } from "@effect/vitest";
import type { AppNotification, MessageListScope } from "@kinglet/contracts";
import { Effect, type Scope, Stream } from "effect";
import type { SqlClient } from "effect/sql";
import { describe, expect } from "vitest";
import { decideAutomatically } from "../src/mail/MailScreener.ts";
import { MailStore } from "../src/mail/MailStore.ts";
import type { UndecidedMessage } from "../src/mail/SenderStore.ts";
import { holdBack } from "./support/delivery.ts";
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
const john = { name: "John Roe", address: "john@example.com" };
const sales = { name: "Acme Sales", address: "sales@example.org" };
const news = { name: "Weekly News", address: "news@example.org" };
const sam = { name: "Sam Poe", address: "sam@example.net" };

const all: MessageListScope = { _tag: "allInboxes" };

const remote = (fake: FakeMailServer, path: string) =>
  (fake.folders.get(path)?.messages ?? []).map((message) => message.header.subject);

const waitForSubjects = (client: Client, scope: MessageListScope, expected: Array<string>) =>
  eventually(
    subjects(client, scope).pipe(
      Effect.map((list) =>
        JSON.stringify(list.toSorted()) === JSON.stringify(expected.toSorted()) ? list : undefined,
      ),
    ),
  );

const pending = (client: Client) =>
  client["screener.senders"]({ decision: "pending" }).pipe(
    Effect.map((senders) => senders.map((sender) => sender.address)),
  );

const waitForPending = (client: Client, expected: Array<string>) =>
  eventually(
    pending(client).pipe(
      Effect.map((list) =>
        JSON.stringify(list.toSorted()) === JSON.stringify(expected.toSorted()) ? list : undefined,
      ),
    ),
  );

const enable = (client: Client, patch: { readonly moveScreenedOut?: boolean } = {}) =>
  client["settings.update"]({ patch: { screener: { enabled: true, ...patch } } }).pipe(
    Effect.andThen(
      eventually(
        client["screener.summary"]().pipe(
          Effect.map((summary) => (summary.grandfathered > 0 ? summary : undefined)),
        ),
      ),
    ),
  );

const withScreener = <A, E>(
  fake: FakeMailServer,
  body: (
    client: Client,
    inbox: MessageListScope,
  ) => Effect.Effect<A, E, Scope.Scope | MailStore | SqlClient.SqlClient>,
  options: { readonly agents?: ReadonlyArray<FakeAgent> } = {},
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
    Effect.provide(
      makeTestApp({ fake, agents: (options.agents ?? []).map((agent) => agent.adapter) }),
    ),
  );

describe("decideAutomatically", () => {
  const message = (overrides: Partial<UndecidedMessage>): UndecidedMessage => ({
    id: "m" as UndecidedMessage["id"],
    accountId: "a" as UndecidedMessage["accountId"],
    mailboxId: "b" as UndecidedMessage["mailboxId"],
    sender: "x@example.com",
    name: "",
    belowMark: false,
    isReply: false,
    current: null,
    ...overrides,
  });

  it("applies the rules in order and lets one allowed message win", () => {
    const decisions = decideAutomatically(
      [
        message({ sender: "me@example.com", belowMark: true, isReply: true }),
        message({ sender: "old@example.com", belowMark: true }),
        message({ sender: "friend@example.com" }),
        message({ sender: "thread@example.com", isReply: true }),
        message({ sender: "new@example.com" }),
        message({ sender: "mixed@example.com" }),
        message({ sender: "mixed@example.com", isReply: true }),
        message({ sender: "waiting@example.com", current: "pending" }),
        message({ sender: "still@example.com", current: "pending", belowMark: true }),
      ],
      new Set(["me@example.com"]),
      new Set(["friend@example.com"]),
    );
    expect(decisions.map((entry) => [entry.address, entry.decision, entry.source])).toEqual([
      ["me@example.com", "pending", "screened"],
      ["old@example.com", "allowed", "grandfathered"],
      ["friend@example.com", "allowed", "contacted"],
      ["thread@example.com", "allowed", "reply"],
      ["new@example.com", "pending", "screened"],
      ["mixed@example.com", "allowed", "reply"],
    ]);
  });
});

describe("screener", () => {
  it.live("grandfathers known senders and hides first-time senders", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    fake.deliver("Sent", "Project kickoff", {
      from: { name: "Jane", address: "jane@example.com" },
      to: [john],
    });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        const summary = yield* enable(client);
        expect(summary.grandfathered).toBe(1);
        yield* waitForSubjects(client, inbox, ["Dinner plans"]);

        fake.deliver("INBOX", "Grow your pipeline", { from: sales });
        fake.deliver("INBOX", "Quick question", { from: sales });
        fake.signal();
        yield* waitForPending(client, [sales.address]);
        expect(yield* subjects(client, inbox)).toEqual(["Dinner plans"]);
        expect(yield* subjects(client, all)).toEqual(["Dinner plans"]);
        const [entry] = yield* client["screener.senders"]({ decision: "pending" });
        expect(entry).toMatchObject({
          address: sales.address,
          name: "Acme Sales",
          decision: "pending",
          messageCount: 2,
          suggestion: null,
        });
        expect(entry?.samples.map((sample) => sample.subject)).toEqual([
          "Quick question",
          "Grow your pipeline",
        ]);
        const counts = yield* client["mailboxes.list"]();
        expect(counts.find((mailbox) => mailbox.role === "inbox")?.unread).toBe(1);
        expect((yield* client["screener.summary"]()).pending).toBe(1);
        expect(remote(fake, "INBOX")).toHaveLength(3);

        yield* client["settings.update"]({ patch: { screener: { enabled: false } } });
        yield* waitForSubjects(client, inbox, [
          "Dinner plans",
          "Grow your pipeline",
          "Quick question",
        ]);
        expect(yield* client["screener.senders"]({ decision: "pending" })).toEqual([]);
      }),
    );
  });

  it.live("counts unread mail that is both pending and screened out once", () => {
    const fake = new FakeMailServer();
    for (const subject of ["Dinner plans", "Lunch on Friday?", "Trip notes", "Book club"])
      fake.deliver("INBOX", subject, { from: jane });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* enable(client);
        fake.deliver("INBOX", "Quick question", { from: sales });
        fake.signal();
        yield* waitForPending(client, [sales.address]);
        const unread = () =>
          client["mailboxes.list"]().pipe(
            Effect.map(
              (mailboxes) => mailboxes.find((mailbox) => mailbox.role === "inbox")?.unread,
            ),
          );
        expect(yield* unread()).toBe(4);
        const scope = inbox._tag === "mailbox" ? inbox.mailboxId : undefined;
        if (scope === undefined) throw new Error("missing inbox");
        const messages = yield* (yield* MailStore).inboxMessagesAbove(scope, 0);
        const held = messages
          .filter((message) =>
            ["Lunch on Friday?", "Quick question"].includes(message.summary.subject),
          )
          .map((message) => message.summary.id);
        yield* holdBack(held);
        expect(yield* unread()).toBe(3);
        expect((yield* subjects(client, inbox)).toSorted()).toEqual([
          "Book club",
          "Dinner plans",
          "Trip notes",
        ]);
      }),
    );
  });

  it.live("lets mail through from people the user wrote to and replies in their threads", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    fake.deliver("Sent", "Project kickoff", {
      from: { name: "Jane", address: "jane@example.com" },
      to: [john],
      messageId: "<kickoff@example.com>",
    });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* enable(client);
        fake.deliver("INBOX", "Re: Project kickoff", {
          from: sam,
          inReplyTo: "<kickoff@example.com>",
        });
        fake.deliver("INBOX", "Notes from John", {
          from: { ...john, address: "John@Example.com" },
        });
        fake.deliver("INBOX", "Limited offer", { from: news });
        fake.signal();
        yield* waitForPending(client, [news.address]);
        yield* waitForSubjects(client, inbox, [
          "Dinner plans",
          "Re: Project kickoff",
          "Notes from John",
        ]);

        yield* client["mail.send"]({
          draft: {
            accountId: (yield* client["accounts.list"]())[0]!.id,
            to: [{ name: "", address: "News@Example.org" }],
            cc: [],
            bcc: [],
            subject: "Unsubscribe",
            text: "Please remove me",
            replyToMessageId: null,
          },
        });
        yield* waitForPending(client, []);
        yield* waitForSubjects(client, inbox, [
          "Dinner plans",
          "Re: Project kickoff",
          "Notes from John",
          "Limited offer",
        ]);
      }),
    );
  });

  it.live("allows, denies and changes decisions without touching the server", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* enable(client);
        fake.deliver("INBOX", "Grow your pipeline", { from: sales });
        fake.deliver("INBOX", "This week", { from: news });
        fake.signal();
        yield* waitForPending(client, [sales.address, news.address]);

        yield* client["screener.decide"]({ addresses: ["News@Example.org"], decision: "allowed" });
        yield* client["screener.decide"]({ addresses: [sales.address], decision: "denied" });
        yield* waitForSubjects(client, inbox, ["Dinner plans", "This week"]);
        expect(yield* pending(client)).toEqual([]);
        const denied = yield* client["screener.senders"]({ decision: "denied" });
        expect(denied.map((sender) => [sender.address, sender.messageCount])).toEqual([
          [sales.address, 1],
        ]);
        expect((yield* client["screener.summary"]()).denied).toBe(1);

        fake.deliver("INBOX", "Following up", { from: sales });
        fake.signal();
        yield* eventually(
          client["screener.senders"]({ decision: "denied" }).pipe(
            Effect.map((list) => (list[0]?.messageCount === 2 ? true : undefined)),
          ),
        );
        expect(yield* subjects(client, inbox)).toEqual(["This week", "Dinner plans"]);

        yield* client["screener.decide"]({ addresses: [sales.address], decision: "allowed" });
        yield* waitForSubjects(client, inbox, [
          "Dinner plans",
          "This week",
          "Grow your pipeline",
          "Following up",
        ]);
        expect(yield* client["screener.senders"]({ decision: "denied" })).toEqual([]);
        expect(remote(fake, "INBOX")).toHaveLength(4);
      }),
    );
  });

  it.live("moves denied mail to a Screened Out folder and back", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* enable(client, { moveScreenedOut: true });
        fake.deliver("INBOX", "Grow your pipeline", { from: sales });
        fake.signal();
        yield* waitForPending(client, [sales.address]);
        expect(remote(fake, "INBOX")).toEqual(["Dinner plans", "Grow your pipeline"]);

        yield* client["screener.decide"]({ addresses: [sales.address], decision: "denied" });
        expect(fake.createdFolders).toEqual(["Screened Out"]);
        expect(remote(fake, "INBOX")).toEqual(["Dinner plans"]);
        expect(remote(fake, "Screened Out")).toEqual(["Grow your pipeline"]);
        yield* eventually(
          client["screener.senders"]({ decision: "denied" }).pipe(
            Effect.map((list) => (list[0]?.messageCount === 1 ? list : undefined)),
          ),
        );

        fake.deliver("INBOX", "Following up", { from: sales });
        fake.signal();
        yield* eventually(
          Effect.sync(() => (remote(fake, "Screened Out").length === 2 ? true : undefined)),
        );
        expect(remote(fake, "INBOX")).toEqual(["Dinner plans"]);

        yield* client["screener.decide"]({ addresses: [sales.address], decision: "allowed" });
        expect(remote(fake, "Screened Out")).toEqual([]);
        expect(remote(fake, "INBOX").toSorted()).toEqual([
          "Dinner plans",
          "Following up",
          "Grow your pipeline",
        ]);
        yield* waitForSubjects(client, inbox, [
          "Dinner plans",
          "Grow your pipeline",
          "Following up",
        ]);
        expect(fake.createdFolders).toEqual(["Screened Out"]);
      }),
    );
  });

  it.live("leaves mail in the inbox when moving is off", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    return withScreener(fake, (client) =>
      Effect.gen(function* () {
        yield* enable(client);
        fake.deliver("INBOX", "Grow your pipeline", { from: sales });
        fake.signal();
        yield* waitForPending(client, [sales.address]);
        yield* client["screener.decide"]({ addresses: [sales.address], decision: "denied" });
        expect(fake.createdFolders).toEqual([]);
        expect(remote(fake, "INBOX")).toEqual(["Dinner plans", "Grow your pipeline"]);
      }),
    );
  });

  it.live("allows the existing mail of an account added while the Screener is on", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Grow your pipeline", { from: sales });
    fake.deliver("Sent", "Project kickoff", {
      from: { name: "Jane", address: "jane@example.com" },
      to: [john],
    });
    return Effect.gen(function* () {
      const client = yield* makeClient;
      yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
      yield* client["accounts.addImap"](input);
      const inbox = yield* inboxScope(client);
      yield* waitForSubjects(client, inbox, ["Grow your pipeline"]);
      expect(yield* pending(client)).toEqual([]);
      fake.deliver("INBOX", "This week", { from: news });
      fake.deliver("INBOX", "Notes from John", { from: john });
      fake.signal();
      yield* waitForPending(client, [news.address]);
      yield* waitForSubjects(client, inbox, ["Grow your pipeline", "Notes from John"]);
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));
  });

  it.live("keeps pending and denied senders when the Screener is turned off and on", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* enable(client);
        fake.deliver("INBOX", "Grow your pipeline", { from: sales });
        fake.deliver("INBOX", "This week", { from: news });
        fake.signal();
        yield* waitForPending(client, [sales.address, news.address]);
        yield* client["screener.decide"]({ addresses: [news.address], decision: "denied" });

        yield* client["settings.update"]({ patch: { screener: { enabled: false } } });
        yield* waitForSubjects(client, inbox, ["Dinner plans", "Grow your pipeline", "This week"]);
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        yield* waitForSubjects(client, inbox, ["Dinner plans"]);
        expect(yield* pending(client)).toEqual([sales.address]);
        const denied = yield* client["screener.senders"]({ decision: "denied" });
        expect(denied.map((sender) => sender.address)).toEqual([news.address]);
      }),
    );
  });

  it.live("screens new senders after the inbox UIDVALIDITY changes", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    fake.deliver("INBOX", "Movie night", { from: jane });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* enable(client);
        fake.folders.set("INBOX", {
          path: "INBOX",
          role: "inbox",
          uidValidity: "2",
          nextUid: 1,
          messages: [],
        });
        fake.deliver("INBOX", "Grow your pipeline", { from: sales });
        fake.deliver("INBOX", "Dinner plans", { from: jane });
        fake.signal();
        yield* waitForPending(client, [sales.address]);
        yield* waitForSubjects(client, inbox, ["Dinner plans"]);
      }),
    );
  });

  it.live("lets a reply through once its References point at the user's mail", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    fake.deliver("Sent", "Project kickoff", {
      from: { name: "Jane", address: "jane@example.com" },
      to: [john],
      messageId: "<kickoff@example.com>",
    });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* enable(client);
        fake.deliver("INBOX", "Re: Project kickoff", {
          from: sam,
          references: ["<elsewhere@example.net>", "<kickoff@example.com>"],
        });
        fake.signal();
        const waiting = yield* eventually(
          Effect.gen(function* () {
            if ((yield* subjects(client, inbox)).includes("Re: Project kickoff")) return [];
            const listed = yield* client["screener.senders"]({ decision: "pending" });
            return listed.length > 0 ? listed : undefined;
          }),
        );
        for (const entry of waiting) {
          yield* client["messages.get"]({ messageId: entry.samples[0]!.messageId });
        }
        fake.deliver("INBOX", "Movie night", { from: jane });
        fake.signal();
        yield* waitForPending(client, []);
        yield* waitForSubjects(client, inbox, [
          "Dinner plans",
          "Re: Project kickoff",
          "Movie night",
        ]);
      }),
    );
  });

  it.live("screens mail that only claims to come from the user", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    return withScreener(fake, (client, inbox) =>
      Effect.gen(function* () {
        yield* enable(client);
        fake.deliver("INBOX", "Invoice attached", {
          from: { name: "Jane", address: "Jane@Example.com" },
          to: [sam],
          messageId: "<spoofed@example.com>",
        });
        fake.deliver("INBOX", "Re: Invoice attached", {
          from: sam,
          inReplyTo: "<spoofed@example.com>",
        });
        fake.signal();
        yield* waitForPending(client, ["jane@example.com", sam.address]);
        expect(yield* subjects(client, inbox)).toEqual(["Dinner plans"]);
      }),
    );
  });

  it.live("rejects a decision without a usable address", () =>
    withScreener(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        yield* client["settings.update"]({ patch: { screener: { enabled: true } } });
        const error = yield* Effect.flip(
          client["screener.decide"]({ addresses: ["  "], decision: "denied" }),
        );
        expect(error.reason).toBe("invalidAddress");
      }),
    ),
  );

  it.live("refuses decisions while the Screener is off", () =>
    withScreener(new FakeMailServer(), (client) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          client["screener.decide"]({ addresses: [sales.address], decision: "denied" }),
        );
        expect(error.reason).toBe("disabled");
        expect(yield* client["screener.senders"]({ decision: "pending" })).toEqual([]);
      }),
    ),
  );

  it.live("does not notify about pending or denied senders", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    return withScreener(fake, (client) =>
      Effect.gen(function* () {
        const received: Array<AppNotification> = [];
        yield* client["notifications.events"]().pipe(
          Stream.runForEach((notification) => Effect.sync(() => received.push(notification))),
          Effect.forkScoped,
        );
        yield* enable(client);
        fake.deliver("INBOX", "Grow your pipeline", { from: sales });
        fake.deliver("INBOX", "See you tonight", { from: jane });
        fake.signal();
        yield* waitForPending(client, [sales.address]);
        const subjectsOf = () =>
          received.flatMap((notification) =>
            notification._tag === "NewMail"
              ? notification.messages.map((message) => message.subject)
              : [],
          );
        yield* eventually(Effect.sync(() => (subjectsOf().length > 0 ? true : undefined)));
        yield* client["screener.decide"]({ addresses: [sales.address], decision: "denied" });
        fake.deliver("INBOX", "Following up", { from: sales });
        fake.deliver("INBOX", "Lunch?", { from: jane });
        fake.signal();
        yield* eventually(Effect.sync(() => (subjectsOf().includes("Lunch?") ? true : undefined)));
        yield* Effect.sleep("200 millis");
        expect(subjectsOf()).toEqual(["See you tonight", "Lunch?"]);
      }),
    );
  });

  it.live("suggests categories without deciding", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Dinner plans", { from: jane });
    const agent = new FakeAgent(
      "claude",
      reply(
        "s",
        'Here you go: [{"address":"News@example.org","category":"Newsletter","reason":"Weekly digest"},{"address":"sales@example.org","category":"outreach","reason":"Sales pitch"},{"address":"other@example.com","category":"person"}]',
      ),
    );
    return withScreener(
      fake,
      (client) =>
        Effect.gen(function* () {
          yield* enable(client);
          fake.deliver("INBOX", "This week", { from: news });
          fake.deliver("INBOX", "Grow your pipeline", { from: sales });
          fake.signal();
          yield* waitForPending(client, [news.address, sales.address]);
          const result = yield* client["screener.suggest"]({ provider: "claude" });
          expect(result).toEqual({ suggested: 2, remaining: 0 });
          expect(agent.turns[0]?.text).toContain("sales@example.org");
          expect(agent.turns[0]?.text).toContain("Grow your pipeline");
          const senders = yield* client["screener.senders"]({ decision: "pending" });
          expect(
            senders
              .map((sender) => [
                sender.address,
                sender.suggestion?.category,
                sender.suggestion?.reason,
              ])
              .toSorted(),
          ).toEqual([
            ["news@example.org", "newsletter", "Weekly digest"],
            ["sales@example.org", "outreach", "Sales pitch"],
          ]);
          expect(yield* client["screener.suggest"]({ provider: "claude" })).toEqual({
            suggested: 0,
            remaining: 0,
          });
          expect(agent.turns).toHaveLength(1);
        }),
      { agents: [agent] },
    );
  });
});
