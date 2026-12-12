import { it } from "@effect/vitest";
import type { ConversationId } from "@kinglet/contracts";
import { Effect } from "effect";
import { describe, expect } from "vitest";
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

const remote = (fake: FakeMailServer, path: string) =>
  (fake.folders.get(path)?.messages ?? []).map((message) => ({
    subject: message.header.subject,
    seen: message.header.flags.seen,
  }));

const withThread = <A, E>(
  fake: FakeMailServer,
  body: (
    client: Client,
    scope: Effect.Success<ReturnType<typeof inboxScope>>,
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    yield* client["accounts.addImap"](input);
    const scope = yield* inboxScope(client);
    yield* eventually(
      subjects(client, scope).pipe(Effect.map((list) => (list.length === 2 ? list : undefined))),
    );
    return yield* body(client, scope);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));

const waitFor = (client: Client, scope: Parameters<typeof subjects>[1], expected: Array<string>) =>
  eventually(
    subjects(client, scope).pipe(
      Effect.map((list) => (JSON.stringify(list) === JSON.stringify(expected) ? list : undefined)),
    ),
  );

describe("muting conversations", () => {
  it.live("archives the conversation now and its later replies", () => {
    const fake = new FakeMailServer();
    const root = fake.deliver("INBOX", "Team offsite");
    fake.deliver("INBOX", "Unrelated");
    return withThread(fake, (client, scope) =>
      Effect.gen(function* () {
        const messages = (yield* client["messages.list"]({ scope, limit: 10 })).messages;
        const offsite = messages.find((message) => message.subject === "Team offsite");
        const muted = yield* client["conversations.mute"]({ messageId: offsite!.id });
        expect(muted.subject).toBe("Team offsite");
        expect(remote(fake, "INBOX").map((m) => m.subject)).toEqual(["Unrelated"]);
        expect(remote(fake, "Archive")).toEqual([{ subject: "Team offsite", seen: true }]);

        fake.deliver("INBOX", "Re: Team offsite", { inReplyTo: `<${root}@example.com>` });
        fake.signal();
        yield* eventually(
          Effect.sync(() =>
            remote(fake, "Archive").some((m) => m.subject === "Re: Team offsite" && m.seen)
              ? true
              : undefined,
          ),
        );
        yield* waitFor(client, scope, ["Unrelated"]);
        expect((yield* client["conversations.muted"]()).map((entry) => entry.id)).toEqual([
          muted.id,
        ]);
      }),
    );
  });

  it.live("leaves new replies in the inbox after unmuting", () => {
    const fake = new FakeMailServer();
    const root = fake.deliver("INBOX", "Team offsite");
    fake.deliver("INBOX", "Unrelated");
    return withThread(fake, (client, scope) =>
      Effect.gen(function* () {
        const messages = (yield* client["messages.list"]({ scope, limit: 10 })).messages;
        const offsite = messages.find((message) => message.subject === "Team offsite");
        const muted = yield* client["conversations.mute"]({ messageId: offsite!.id });
        yield* client["conversations.unmute"]({ id: muted.id });
        expect(yield* client["conversations.muted"]()).toEqual([]);

        fake.deliver("INBOX", "Re: Team offsite", { inReplyTo: `<${root}@example.com>` });
        fake.signal();
        yield* waitFor(client, scope, ["Re: Team offsite", "Unrelated"]);
        const error = yield* Effect.flip(
          client["conversations.unmute"]({ id: "missing" as ConversationId }),
        );
        expect(error.reason).toBe("notFound");
      }),
    );
  });

  it.live("only marks muted mail read when the account has no archive folder", () => {
    const fake = new FakeMailServer();
    fake.folders.delete("Archive");
    fake.deliver("INBOX", "Team offsite");
    fake.deliver("INBOX", "Unrelated");
    return withThread(fake, (client, scope) =>
      Effect.gen(function* () {
        const messages = (yield* client["messages.list"]({ scope, limit: 10 })).messages;
        const offsite = messages.find((message) => message.subject === "Team offsite");
        yield* client["conversations.mute"]({ messageId: offsite!.id });
        yield* Effect.sleep("300 millis");
        expect(remote(fake, "INBOX")).toEqual([
          { subject: "Team offsite", seen: true },
          { subject: "Unrelated", seen: false },
        ]);
        expect(fake.seenFlagsSet).toHaveLength(1);
      }),
    );
  });
});
