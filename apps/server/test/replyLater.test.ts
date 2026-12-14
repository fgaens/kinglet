import { it } from "@effect/vitest";
import type {
  AccountId,
  IsoDateTime,
  MessageId,
  MessageListScope,
  ReplyLaterEntry,
} from "@kinglet/contracts";
import { Effect, Exit, Fiber, Queue, Stream, type Scope } from "effect";
import { describe, expect } from "vitest";
import type { RuntimeEvent } from "../src/agents/AgentProvider.ts";
import { cleanDraft, replyDraftPrompt } from "../src/agents/replyDraftPrompt.ts";
import { FakeAgent, reply, type Script } from "./support/FakeAgent.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const bob = { name: "Bob Doe", address: "bob@example.com" };
const replyLaterScope: MessageListScope = { _tag: "replyLater" };

interface Harness {
  readonly client: Client;
  readonly fake: FakeMailServer;
  readonly accountId: AccountId;
  readonly idOf: (subject: string) => Effect.Effect<MessageId>;
  readonly pile: Effect.Effect<ReadonlyArray<ReplyLaterEntry>>;
}

const withPile = <A, E>(
  setup: (fake: FakeMailServer) => void,
  body: (harness: Harness) => Effect.Effect<A, E, Scope.Scope>,
  agents: ReadonlyArray<FakeAgent> = [],
) => {
  const fake = new FakeMailServer();
  setup(fake);
  return Effect.gen(function* () {
    const client = yield* makeClient;
    const account = yield* client["accounts.addImap"](input);
    yield* inboxScope(client);
    const idOf = (subject: string) =>
      eventually(
        client["messages.list"]({ scope: { _tag: "allInboxes" }, limit: 50 }).pipe(
          Effect.map(
            (result) => result.messages.find((message) => message.subject === subject)?.id,
          ),
        ),
      );
    return yield* body({
      client,
      fake,
      accountId: account.id,
      idOf,
      pile: client["replyLater.list"](),
    });
  }).pipe(
    Effect.scoped,
    Effect.provide(makeTestApp({ fake, agents: agents.map((agent) => agent.adapter) })),
  );
};

const lunch = (fake: FakeMailServer) => {
  fake.deliver("INBOX", "Lunch on Friday?", { from: bob, messageId: "<lunch@example.com>" });
  fake.deliver("INBOX", "Quarterly report", { messageId: "<report@example.com>" });
};

const subjectsIn = (client: Client, scope: MessageListScope) =>
  client["messages.list"]({ scope, limit: 50 }).pipe(
    Effect.map((result) => result.messages.map((message) => message.subject)),
  );

describe("Reply Later pile", () => {
  it.live("adds a conversation once, lists it and removes it", () =>
    withPile(lunch, ({ client, idOf, pile }) =>
      Effect.gen(function* () {
        const events = yield* client["mail.events"]().pipe(
          Stream.filter((event) => event._tag === "ReplyLaterChanged"),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkScoped,
        );
        yield* Effect.sleep("100 millis");
        const lunchId = yield* idOf("Lunch on Friday?");
        const before = Date.now();
        const result = yield* client["replyLater.add"]({ messageIds: [lunchId] });
        expect(result.added).toBe(1);
        const [entry] = yield* pile;
        expect(entry).toMatchObject({
          messageId: lunchId,
          subject: "Lunch on Friday?",
          from: [bob],
          snoozedUntil: null,
          draft: null,
        });
        expect(Date.parse(entry!.addedAt)).toBeGreaterThanOrEqual(before - 1000);
        expect(yield* subjectsIn(client, replyLaterScope)).toEqual(["Lunch on Friday?"]);
        yield* Fiber.join(events);

        const again = yield* client["replyLater.add"]({ messageIds: [lunchId] });
        expect(again).toEqual({ added: 0, ids: [entry!.id] });
        expect(yield* pile).toHaveLength(1);

        yield* client["replyLater.remove"]({ ids: [entry!.id] });
        expect(yield* pile).toEqual([]);
        expect(yield* subjectsIn(client, { _tag: "allInboxes" })).toContain("Lunch on Friday?");
        const missing = yield* Effect.exit(client["replyLater.remove"]({ ids: [entry!.id] }));
        expect(Exit.isFailure(missing)).toBe(true);
      }),
    ),
  );

  it.live("keeps one entry per conversation and follows new replies", () =>
    withPile(lunch, ({ client, fake, idOf, pile }) =>
      Effect.gen(function* () {
        const lunchId = yield* idOf("Lunch on Friday?");
        yield* client["replyLater.add"]({ messageIds: [lunchId] });
        fake.deliver("INBOX", "Re: Lunch on Friday?", {
          from: bob,
          messageId: "<lunch-2@example.com>",
          inReplyTo: "<lunch@example.com>",
          date: new Date(Date.UTC(2026, 0, 2)),
        });
        fake.signal();
        const followUpId = yield* idOf("Re: Lunch on Friday?");
        const [entry] = yield* eventually(
          pile.pipe(Effect.map((list) => (list[0]?.messageId === followUpId ? list : undefined))),
        );
        expect(entry?.messageIds).toEqual(expect.arrayContaining([lunchId, followUpId]));
        const result = yield* client["replyLater.add"]({ messageIds: [followUpId] });
        expect(result.added).toBe(0);
        expect(yield* pile).toHaveLength(1);
      }),
    ),
  );

  it.live("keeps the order in which messages were added at the same moment", () => {
    const subjects = ["Topic 6", "Topic 2", "Topic 5", "Topic 1", "Topic 4", "Topic 3"];
    return withPile(
      (fake) => {
        for (const subject of subjects) {
          fake.deliver("INBOX", subject, {
            messageId: `<${subject.replace(" ", "-")}@example.com>`,
          });
        }
      },
      ({ client, idOf, pile }) =>
        Effect.gen(function* () {
          const ids = yield* Effect.forEach(subjects, idOf);
          yield* client["replyLater.add"]({ messageIds: ids });
          expect((yield* pile).map((entry) => entry.subject)).toEqual(subjects);
          expect(yield* subjectsIn(client, replyLaterScope)).toEqual(subjects);
        }),
    );
  });

  it.live("adds several messages at once and reports how many are new", () =>
    withPile(lunch, ({ client, idOf, pile }) =>
      Effect.gen(function* () {
        const lunchId = yield* idOf("Lunch on Friday?");
        const reportId = yield* idOf("Quarterly report");
        yield* client["replyLater.add"]({ messageIds: [lunchId] });
        const result = yield* client["replyLater.add"]({ messageIds: [lunchId, reportId] });
        expect(result.added).toBe(1);
        expect((yield* pile).map((entry) => entry.subject)).toEqual([
          "Lunch on Friday?",
          "Quarterly report",
        ]);
      }),
    ),
  );

  it.live("works across accounts", () =>
    withPile(lunch, ({ client, accountId, pile }) =>
      Effect.gen(function* () {
        const other = yield* client["accounts.addImap"]({
          ...input,
          email: "jane@example.org",
          imap: { ...input.imap, host: "imap.example.org" },
        });
        const ids = yield* eventually(
          client["messages.list"]({ scope: { _tag: "allInboxes" }, limit: 50 }).pipe(
            Effect.map((result) => {
              const lunches = result.messages.filter(
                (message) => message.subject === "Lunch on Friday?",
              );
              return lunches.length === 2 ? lunches.map((message) => message.id) : undefined;
            }),
          ),
        );
        yield* client["replyLater.add"]({ messageIds: ids });
        const entries = yield* pile;
        expect(entries.map((entry) => entry.accountId).toSorted()).toEqual(
          [accountId, other.id].toSorted(),
        );
      }),
    ),
  );

  it.live("refuses messages without any Message-ID header", () =>
    withPile(
      (fake) => {
        fake.deliver("INBOX", "No id");
        const message = fake.folders.get("INBOX")!.messages[0]!;
        message.header = { ...message.header, messageId: null };
      },
      ({ client, idOf }) =>
        Effect.gen(function* () {
          const id = yield* idOf("No id");
          const exit = yield* Effect.exit(client["replyLater.add"]({ messageIds: [id] }));
          expect(exit).toMatchObject({
            _tag: "Failure",
            cause: { reasons: [{ error: { reason: "noMessageId" } }] },
          });
        }),
    ),
  );
});

describe("Reply Later removal on reply", () => {
  it.live("removes the entry when the user replies from Kinglet, not when forwarding", () =>
    withPile(lunch, ({ client, accountId, idOf, pile }) =>
      Effect.gen(function* () {
        const lunchId = yield* idOf("Lunch on Friday?");
        yield* client["replyLater.add"]({ messageIds: [lunchId] });
        const send = (replyToMessageId: MessageId | null, subject: string) =>
          client["mail.send"]({
            draft: {
              accountId,
              to: [bob],
              cc: [],
              bcc: [],
              subject,
              text: "Friday works.",
              replyToMessageId,
            },
          });
        yield* send(null, "Fwd: Lunch on Friday?");
        expect(yield* pile).toHaveLength(1);
        yield* send(lunchId, "Re: Lunch on Friday?");
        expect(yield* pile).toEqual([]);
      }),
    ),
  );

  it.live("removes the entry when a later reply shows up in Sent, but not an older one", () =>
    withPile(
      (fake) => {
        lunch(fake);
        fake.deliver("Sent", "Re: Quarterly report", {
          from: { name: "Jane", address: "jane@example.com" },
          inReplyTo: "<report@example.com>",
          date: new Date(Date.UTC(2026, 0, 1, 12)),
        });
      },
      ({ client, fake, idOf, pile }) =>
        Effect.gen(function* () {
          const lunchId = yield* idOf("Lunch on Friday?");
          const reportId = yield* idOf("Quarterly report");
          yield* client["replyLater.add"]({ messageIds: [lunchId, reportId] });
          const sent = yield* eventually(
            client["mailboxes.list"]().pipe(
              Effect.map((list) => list.find((mailbox) => mailbox.role === "sent")),
            ),
          );
          yield* eventually(
            client["messages.list"]({
              scope: { _tag: "mailbox", mailboxId: sent.id },
              limit: 10,
            }).pipe(Effect.map((result) => (result.messages.length === 1 ? true : undefined))),
          );
          expect((yield* pile).map((entry) => entry.subject)).toEqual([
            "Lunch on Friday?",
            "Quarterly report",
          ]);

          fake.deliver("Sent", "Re: Lunch on Friday?", {
            from: { name: "Jane", address: "jane@example.com" },
            to: [bob],
            inReplyTo: "<lunch@example.com>",
            date: new Date(Date.now() + 60_000),
          });
          fake.signal();
          const left = yield* eventually(
            pile.pipe(Effect.map((list) => (list.length === 1 ? list : undefined))),
          );
          expect(left.map((entry) => entry.subject)).toEqual(["Quarterly report"]);
        }),
    ),
  );
});

describe("Reply Later and snooze", () => {
  it.live("hides a snoozed entry from the scope until it is unsnoozed", () =>
    withPile(lunch, ({ client, idOf, pile }) =>
      Effect.gen(function* () {
        const lunchId = yield* idOf("Lunch on Friday?");
        yield* client["replyLater.add"]({ messageIds: [lunchId] });
        const until = new Date(Date.now() + 86_400_000).toISOString() as IsoDateTime;
        yield* client["messages.snooze"]({ messageIds: [lunchId], until });
        expect(yield* subjectsIn(client, replyLaterScope)).toEqual([]);
        const [entry] = yield* pile;
        expect(entry?.snoozedUntil).toBe(until);
        yield* client["messages.unsnooze"]({ messageIds: [lunchId] });
        expect(yield* subjectsIn(client, replyLaterScope)).toEqual(["Lunch on Friday?"]);
        expect((yield* pile)[0]?.snoozedUntil).toBeNull();
      }),
    ),
  );
});

const failing: Script = () =>
  Stream.make(
    { _tag: "SessionStarted", sessionId: "s" },
    { _tag: "Error", message: "Rate limited" },
    {
      _tag: "TurnCompleted",
      usage: { inputTokens: 0, outputTokens: 0, costUsd: null, cumulative: false },
    },
  );

const draftOf = (pile: Harness["pile"], subject: string, status: "ready" | "failed") =>
  eventually(
    pile.pipe(
      Effect.map((list) => {
        const entry = list.find((candidate) => candidate.subject === subject);
        return entry?.draft?.status === status ? entry.draft : undefined;
      }),
    ),
  );

describe("Reply Later drafts", () => {
  it.live("drafts a reply without sending anything", () => {
    const agent = new FakeAgent("claude", reply("s", "Thanks Bob, Friday works.\n\nJane"));
    return withPile(
      lunch,
      ({ client, fake, idOf, pile }) =>
        Effect.gen(function* () {
          const lunchId = yield* idOf("Lunch on Friday?");
          const [id] = (yield* client["replyLater.add"]({ messageIds: [lunchId] })).ids;
          yield* client["replyLater.draft"]({ id: id!, provider: "claude" });
          const draft = yield* draftOf(pile, "Lunch on Friday?", "ready");
          expect(draft).toMatchObject({
            text: "Thanks Bob, Friday works.\n\nJane",
            error: null,
            provider: "claude",
            stale: false,
          });
          expect(fake.sent).toEqual([]);
          expect(agent.turns[0]?.mcp).toBeNull();
          expect(agent.turns[0]?.text).toContain("Body of Lunch on Friday?");
          yield* client["replyLater.discardDraft"]({ id: id! });
          expect((yield* pile)[0]?.draft).toBeNull();
        }),
      [agent],
    );
  });

  it.live("marks a failed draft and can retry it", () => {
    const agent = new FakeAgent("claude", failing);
    return withPile(
      lunch,
      ({ client, idOf, pile }) =>
        Effect.gen(function* () {
          const lunchId = yield* idOf("Lunch on Friday?");
          const [id] = (yield* client["replyLater.add"]({ messageIds: [lunchId] })).ids;
          yield* client["replyLater.draft"]({ id: id!, provider: "claude" });
          const failed = yield* draftOf(pile, "Lunch on Friday?", "failed");
          expect(failed.error).toBe("Rate limited");
          agent.script = reply("s", "Sounds good.");
          yield* client["replyLater.draft"]({ id: id!, provider: "claude" });
          expect((yield* draftOf(pile, "Lunch on Friday?", "ready")).text).toBe("Sounds good.");
        }),
      [agent],
    );
  });

  it.live("drafts all entries without a pending or ready draft", () => {
    const agent = new FakeAgent("claude", reply("s", "Draft"));
    return withPile(
      (fake) => {
        lunch(fake);
        fake.deliver("INBOX", "Contract review", { messageId: "<contract@example.com>" });
      },
      ({ client, idOf, pile }) =>
        Effect.gen(function* () {
          const ids = yield* Effect.forEach(
            ["Lunch on Friday?", "Quarterly report", "Contract review"],
            idOf,
          );
          const added = yield* client["replyLater.add"]({ messageIds: ids });
          yield* client["replyLater.draft"]({ id: added.ids[0]!, provider: "claude" });
          yield* draftOf(pile, "Lunch on Friday?", "ready");
          const result = yield* client["replyLater.draftAll"]({ provider: "claude" });
          expect(result).toEqual({ queued: 2 });
          yield* draftOf(pile, "Quarterly report", "ready");
          yield* draftOf(pile, "Contract review", "ready");
          expect(agent.turns).toHaveLength(3);
        }),
      [agent],
    );
  });

  it.live("drafts without marking the conversation as read", () => {
    const agent = new FakeAgent("claude", reply("s", "Draft"));
    return withPile(
      lunch,
      ({ client, fake, idOf, pile }) =>
        Effect.gen(function* () {
          const lunchId = yield* idOf("Lunch on Friday?");
          const [id] = (yield* client["replyLater.add"]({ messageIds: [lunchId] })).ids;
          yield* client["replyLater.draft"]({ id: id!, provider: "claude" });
          yield* draftOf(pile, "Lunch on Friday?", "ready");
          yield* client["replyLater.draftAll"]({ provider: "claude" });
          expect(fake.seenFlagsSet).toEqual([]);
          expect(fake.folders.get("INBOX")!.messages[0]!.header.flags.seen).toBe(false);
          expect((yield* pile)[0]?.unread).toBe(true);
        }),
      [agent],
    );
  });

  it.live("skips queued drafts that were cancelled or removed before they started", () => {
    const release = Effect.runSync(Queue.unbounded<void>());
    const agent = new FakeAgent("claude", (_input, turn) =>
      Stream.fromEffect(Queue.take(release)).pipe(
        Stream.flatMap(() =>
          Stream.fromIterable<RuntimeEvent>([
            { _tag: "SessionStarted", sessionId: "s" },
            { _tag: "MessageCompleted", messageId: `m${turn}`, text: `Draft ${turn}` },
            { _tag: "TurnCompleted", usage: null },
          ]),
        ),
      ),
    );
    return withPile(
      (fake) => {
        lunch(fake);
        fake.deliver("INBOX", "Contract review", { messageId: "<contract@example.com>" });
      },
      ({ client, idOf, pile }) =>
        Effect.gen(function* () {
          const ids = yield* Effect.forEach(
            ["Lunch on Friday?", "Quarterly report", "Contract review"],
            idOf,
          );
          const added = yield* client["replyLater.add"]({ messageIds: ids });
          const [lunchEntry, reportEntry] = added.ids;
          yield* client["replyLater.draft"]({ id: lunchEntry!, provider: "claude" });
          yield* eventually(Effect.sync(() => (agent.turns.length === 1 ? true : undefined)));
          expect(yield* client["replyLater.draftAll"]({ provider: "claude" })).toEqual({
            queued: 2,
          });
          yield* client["replyLater.remove"]({ ids: [reportEntry!] });
          yield* client["replyLater.cancelDrafts"]();
          const statuses = (yield* pile).map((entry) => [entry.subject, entry.draft?.status]);
          expect(statuses).toEqual([
            ["Lunch on Friday?", "pending"],
            ["Contract review", undefined],
          ]);
          yield* Queue.offer(release, undefined);
          expect((yield* draftOf(pile, "Lunch on Friday?", "ready")).text).toBe("Draft 1");
          yield* Queue.offerAll(release, [undefined, undefined]);
          yield* Effect.sleep("200 millis");
          expect(agent.turns).toHaveLength(1);
          expect(
            (yield* pile).find((entry) => entry.subject === "Contract review")?.draft,
          ).toBeNull();
        }),
      [agent],
    );
  });

  it.live("refuses to draft with an unavailable agent", () => {
    const agent = new FakeAgent("claude", reply("s", "Draft"));
    agent.authenticated = false;
    return withPile(
      lunch,
      ({ client, idOf, pile }) =>
        Effect.gen(function* () {
          const lunchId = yield* idOf("Lunch on Friday?");
          const [id] = (yield* client["replyLater.add"]({ messageIds: [lunchId] })).ids;
          const exit = yield* Effect.exit(
            client["replyLater.draft"]({ id: id!, provider: "claude" }),
          );
          expect(exit).toMatchObject({
            _tag: "Failure",
            cause: { reasons: [{ error: { reason: "unavailable" } }] },
          });
          expect((yield* pile)[0]?.draft).toBeNull();
        }),
      [agent],
    );
  });
});

describe("reply draft prompt", () => {
  it("puts earlier messages before the message to answer and strips fences", () => {
    const prompt = replyDraftPrompt({
      user: { name: "Jane Doe", address: "jane@example.com" },
      target: {
        summary: {
          id: "m2" as MessageId,
          accountId: "a" as AccountId,
          mailboxId: "b" as never,
          subject: "Re: Lunch",
          from: [bob],
          to: [],
          cc: [],
          date: "2026-12-02T10:00:00.000Z" as IsoDateTime,
          flags: { seen: true, flagged: false, answered: false, draft: false },
          hasAttachments: false,
          snippet: "",
          size: 1,
        },
        messageIdHeader: "<m2@example.com>",
        inReplyTo: "<m1@example.com>",
        references: [],
        replyTo: [],
        text: "Does noon work?",
        html: null,
        attachments: [],
        unsubscribe: null,
      },
      earlier: [{ from: bob, date: "2026-12-01T10:00:00.000Z", text: "Lunch Friday?" }],
    });
    expect(prompt.indexOf("Lunch Friday?")).toBeLessThan(prompt.indexOf("Does noon work?"));
    expect(prompt).toContain("Jane Doe <jane@example.com>");
    expect(cleanDraft("```markdown\nHi Bob\n```")).toBe("Hi Bob");
    expect(cleanDraft("Subject: Re: Lunch\n\nHi Bob")).toBe("Hi Bob");
  });
});
