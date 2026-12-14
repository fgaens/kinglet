import { it } from "@effect/vitest";
import type { AppNotification, ThreadStatus } from "@kinglet/contracts";
import { Effect, Stream } from "effect";
import { describe, expect } from "vitest";
import { attentionReason } from "../src/notifications/Notifier.ts";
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

const newMailSubjects = (received: ReadonlyArray<AppNotification>) =>
  received.flatMap((notification) =>
    notification._tag === "NewMail" ? notification.messages.map((message) => message.subject) : [],
  );

const until = (received: ReadonlyArray<AppNotification>, expected: ReadonlyArray<string>) =>
  eventually(
    Effect.sync(() => {
      const list = newMailSubjects(received);
      return list.length >= expected.length ? list : undefined;
    }),
  );

describe("new mail notifications", () => {
  it.live("announces unread arrivals but not existing, read or muted mail", () => {
    const fake = new FakeMailServer();
    const root = fake.deliver("INBOX", "Team offsite");
    fake.deliver("INBOX", "Already there");
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const received = yield* collect(client);
      yield* client["accounts.addImap"](input);
      const scope = yield* inboxScope(client);
      const messages = yield* eventually(
        client["messages.list"]({ scope, limit: 10 }).pipe(
          Effect.map((result) => (result.messages.length === 2 ? result.messages : undefined)),
        ),
      );
      const offsite = messages.find((message) => message.subject === "Team offsite");
      yield* client["conversations.mute"]({ messageId: offsite!.id });

      fake.deliver("INBOX", "Re: Team offsite", { inReplyTo: `<${root}@example.com>` });
      fake.deliver("INBOX", "Read elsewhere", { flags: { seen: true } });
      fake.deliver("INBOX", "Lunch");
      fake.signal();

      expect(yield* until(received, ["Lunch"])).toEqual(["Lunch"]);
      yield* Effect.sleep("200 millis");
      expect(newMailSubjects(received)).toEqual(["Lunch"]);
      const notification = received.find((entry) => entry._tag === "NewMail");
      expect(notification?._tag === "NewMail" && notification.messages[0]?.from).toBe("Sender");
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));
  });

  it.live("keeps announcing after the inbox was rebuilt on the server", () => {
    const fake = new FakeMailServer();
    for (let n = 0; n < 5; n++) fake.deliver("INBOX", `Before ${n}`);
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const received = yield* collect(client);
      const account = yield* client["accounts.addImap"](input);
      const scope = yield* inboxScope(client);
      yield* eventually(
        subjects(client, scope).pipe(Effect.map((s) => (s.length === 5 ? s : undefined))),
      );
      fake.folders.set("INBOX", {
        path: "INBOX",
        role: "inbox",
        uidValidity: "2",
        nextUid: 1,
        messages: [],
      });
      fake.deliver("INBOX", "Restored");
      yield* client["accounts.syncNow"]({ accountId: account.id });
      yield* eventually(
        subjects(client, scope).pipe(
          Effect.map((s) => (s.length === 1 && s[0] === "Restored" ? s : undefined)),
        ),
      );
      yield* Effect.sleep("200 millis");
      expect(newMailSubjects(received)).toEqual([]);

      fake.deliver("INBOX", "After the rebuild");
      fake.signal();
      expect(yield* until(received, ["After the rebuild"])).toEqual(["After the rebuild"]);
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));
  });

  it.live("does not announce older history", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Ancient unread");
    for (let n = 0; n < 500; n++) fake.deliver("INBOX", `Read ${n}`, { flags: { seen: true } });
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const received = yield* collect(client);
      yield* client["accounts.addImap"](input);
      const scope = yield* inboxScope(client);
      yield* eventually(
        subjects(client, scope).pipe(Effect.map((list) => (list.length > 0 ? list : undefined))),
      );
      yield* client["messages.loadOlder"]({ scope });
      yield* eventually(
        client["messages.list"]({ scope, limit: 1000 }).pipe(
          Effect.map((result) =>
            result.messages.some((message) => message.subject === "Ancient unread")
              ? true
              : undefined,
          ),
        ),
      );
      fake.deliver("INBOX", "Fresh");
      fake.signal();
      yield* until(received, ["Fresh"]);
      yield* Effect.sleep("200 millis");
      expect(newMailSubjects(received)).toEqual(["Fresh"]);
    }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));
  });
});

describe("assistant notifications", () => {
  const idle: ThreadStatus = { _tag: "idle" };
  const running: ThreadStatus = { _tag: "running" };
  const approval: ThreadStatus = { _tag: "awaitingApproval" };
  const failed: ThreadStatus = { _tag: "error", message: "Rate limited" };

  it("derives the reason from the previous snapshot", () => {
    expect(attentionReason(undefined, { status: running, turns: 0 })).toBeNull();
    expect(attentionReason(undefined, { status: idle, turns: 1 })).toBe("finished");
    expect(attentionReason({ status: running, turns: 1 }, { status: idle, turns: 2 })).toBe(
      "finished",
    );
    expect(attentionReason({ status: running, turns: 1 }, { status: idle, turns: 1 })).toBeNull();
    expect(attentionReason({ status: running, turns: 0 }, { status: approval, turns: 0 })).toBe(
      "approval",
    );
    expect(
      attentionReason({ status: approval, turns: 0 }, { status: approval, turns: 0 }),
    ).toBeNull();
    expect(
      attentionReason(
        { status: running, turns: 0 },
        { status: { _tag: "awaitingAnswer" }, turns: 0 },
      ),
    ).toBe("question");
    expect(attentionReason({ status: running, turns: 0 }, { status: failed, turns: 0 })).toBe(
      "failed",
    );
    expect(attentionReason({ status: failed, turns: 0 }, { status: failed, turns: 0 })).toBeNull();
  });

  it.live("announces a finished reply", () => {
    const claude = new FakeAgent("claude", reply("s", "Hi"));
    return Effect.gen(function* () {
      const client = yield* makeClient;
      const received = yield* collect(client);
      const thread = yield* client["threads.create"]({
        provider: "claude",
        mode: "approval-required",
        contextMessageId: null,
        text: "Summarize unread",
      });
      const attention = yield* eventually(
        Effect.sync(() => received.find((entry) => entry._tag === "ThreadAttention")),
      );
      expect(attention).toEqual({
        _tag: "ThreadAttention",
        threadId: thread.id,
        title: thread.title,
        provider: "claude",
        reason: "finished",
        message: null,
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(makeTestApp({ fake: new FakeMailServer(), agents: [claude.adapter] })),
    );
  });
});
