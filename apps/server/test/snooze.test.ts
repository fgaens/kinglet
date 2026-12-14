import { it } from "@effect/vitest";
import type { IsoDateTime, MessageListScope } from "@kinglet/contracts";
import { Effect, type Scope } from "effect";
import { describe, expect } from "vitest";
import { MailSnooze } from "../src/mail/MailSnooze.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, subjects } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const snoozedScope: MessageListScope = { _tag: "snoozed" };
const inMinutes = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000).toISOString() as IsoDateTime;

const setup = Effect.gen(function* () {
  const client = yield* makeClient;
  yield* client["accounts.addImap"](input);
  const scope = yield* inboxScope(client);
  const messages = yield* eventually(
    client["messages.list"]({ scope, limit: 10 }).pipe(
      Effect.map((result) => (result.messages.length === 2 ? result.messages : undefined)),
    ),
  );
  const later = messages.find((message) => message.subject === "Later");
  if (later === undefined) return yield* Effect.die("missing message");
  return { client, scope, later };
});

const run = <A, E>(
  fake: FakeMailServer,
  body: Effect.Effect<A, E, Effect.Services<typeof setup> | MailSnooze | Scope.Scope>,
) => body.pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));

describe("snooze", () => {
  it.live("hides a snoozed message until it is unsnoozed", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Now");
    fake.deliver("INBOX", "Later");
    return run(
      fake,
      Effect.gen(function* () {
        const { client, scope, later } = yield* setup;
        const until = inMinutes(60);
        yield* client["messages.snooze"]({ messageIds: [later.id], until });
        expect(yield* subjects(client, scope)).toEqual(["Now"]);
        expect(yield* subjects(client, { _tag: "allInboxes" })).toEqual(["Now"]);
        expect(yield* subjects(client, snoozedScope)).toEqual(["Later"]);
        expect(yield* client["snooze.list"]()).toEqual([{ messageId: later.id, until }]);
        const snoozedList = yield* client["messages.list"]({ scope: snoozedScope, limit: 10 });
        expect(snoozedList.hasMoreRemote).toBe(false);

        yield* client["messages.unsnooze"]({ messageIds: [later.id] });
        expect(yield* subjects(client, scope)).toEqual(["Later", "Now"]);
        expect(yield* client["snooze.list"]()).toEqual([]);
      }),
    );
  });

  it.live("brings a due message back as unread", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Now");
    fake.deliver("INBOX", "Later", { flags: { seen: true } });
    return run(
      fake,
      Effect.gen(function* () {
        const { client, scope, later } = yield* setup;
        yield* client["messages.snooze"]({ messageIds: [later.id], until: inMinutes(-1) });
        expect(yield* subjects(client, scope)).toEqual(["Now"]);

        yield* (yield* MailSnooze).releaseDue;

        expect(yield* subjects(client, snoozedScope)).toEqual([]);
        const back = (yield* client["messages.list"]({ scope, limit: 10 })).messages.find(
          (message) => message.id === later.id,
        );
        expect(back?.flags.seen).toBe(false);
        const remote = fake.folders
          .get("INBOX")
          ?.messages.find((m) => m.header.subject === "Later");
        expect(remote?.header.flags.seen).toBe(false);
      }),
    );
  });

  it.live("rejects unknown messages", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Now");
    fake.deliver("INBOX", "Later");
    return run(
      fake,
      Effect.gen(function* () {
        const { client } = yield* setup;
        const error = yield* Effect.flip(
          client["messages.snooze"]({ messageIds: ["missing" as never], until: inMinutes(5) }),
        );
        expect(error.reason).toBe("notFound");
      }),
    );
  });

  it.live("rejects a time that is not a date and stores a comparable instant", () => {
    const fake = new FakeMailServer();
    fake.deliver("INBOX", "Now");
    fake.deliver("INBOX", "Later");
    return run(
      fake,
      Effect.gen(function* () {
        const { client, later } = yield* setup;
        const error = yield* Effect.flip(
          client["messages.snooze"]({ messageIds: [later.id], until: "tomorrow" as never }),
        );
        expect(error.reason).toBe("protocol");
        yield* client["messages.snooze"]({
          messageIds: [later.id],
          until: "2999-01-01T09:00:00+01:00" as never,
        });
        const snoozes = yield* client["snooze.list"]();
        expect(snoozes.map((snooze) => snooze.until)).toEqual(["2999-01-01T08:00:00.000Z"]);
      }),
    );
  });
});
