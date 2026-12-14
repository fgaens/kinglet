import { it } from "@effect/vitest";
import type { AccountId, FollowUpId, IsoDateTime } from "@kinglet/contracts";
import { Effect, type Scope } from "effect";
import { describe, expect } from "vitest";
import { MailStore } from "../src/mail/MailStore.ts";
import { FakeMailServer } from "./support/FakeMailServer.ts";
import { eventually, inboxScope, input, makeClient, type Client } from "./support/mailClient.ts";
import { makeTestApp } from "./support/testApp.ts";

const bob = { name: "Bob", address: "bob@example.com" };
const day = 24 * 60 * 60 * 1000;

const draft = (accountId: AccountId, followUpDays?: number) => ({
  accountId,
  to: [bob],
  cc: [],
  bcc: [],
  subject: "Contract draft",
  text: "Could you check this?",
  replyToMessageId: null,
  ...(followUpDays === undefined ? {} : { followUpDays }),
});

const withAccount = <A, E>(
  fake: FakeMailServer,
  body: (client: Client, accountId: AccountId) => Effect.Effect<A, E, MailStore | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    const account = yield* client["accounts.addImap"](input);
    yield* inboxScope(client);
    return yield* body(client, account.id);
  }).pipe(Effect.scoped, Effect.provide(makeTestApp({ fake })));

describe("follow-ups", () => {
  it.live("tracks a message sent with a reminder", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        yield* client["mail.send"]({ draft: draft(accountId) });
        expect(yield* client["followUps.list"]()).toEqual([]);

        const before = Date.now();
        yield* client["mail.send"]({ draft: draft(accountId, 3) });
        const [followUp] = yield* client["followUps.list"]();
        expect(followUp).toMatchObject({
          accountId,
          subject: "Contract draft",
          to: [bob],
          due: false,
        });
        const gap = Date.parse(followUp!.remindAt) - Date.parse(followUp!.sentAt);
        expect(gap).toBe(3 * day);
        expect(Date.parse(followUp!.sentAt)).toBeGreaterThanOrEqual(before - 1000);
      }),
    );
  });

  it.live("stops tracking once a reply arrives in the inbox", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const sent = yield* client["mail.send"]({ draft: draft(accountId, 1) });
        yield* client["accounts.syncNow"]({ accountId });
        expect(yield* client["followUps.list"]()).toHaveLength(1);

        fake.deliver("INBOX", "Re: Contract draft", { inReplyTo: sent.messageIdHeader });
        fake.signal();
        yield* eventually(
          client["followUps.list"]().pipe(
            Effect.map((list) => (list.length === 0 ? true : undefined)),
          ),
        );
      }),
    );
  });

  it.live("keeps tracking when the only later message is the user's own", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const sent = yield* client["mail.send"]({ draft: draft(accountId, 1) });
        fake.deliver("INBOX", "Re: Contract draft", {
          inReplyTo: sent.messageIdHeader,
          from: { name: "Jane", address: "jane@example.com" },
        });
        fake.deliver("INBOX", "Marker");
        fake.signal();
        const scope = yield* inboxScope(client);
        yield* eventually(
          client["messages.list"]({ scope, limit: 10 }).pipe(
            Effect.map((result) =>
              result.messages.some((message) => message.subject === "Marker") ? true : undefined,
            ),
          ),
        );
        yield* Effect.sleep("300 millis");
        expect(yield* client["followUps.list"]()).toHaveLength(1);
      }),
    );
  });

  it.live("lists overdue follow-ups as due and lets the user dismiss them", () => {
    const fake = new FakeMailServer();
    return withAccount(fake, (client, accountId) =>
      Effect.gen(function* () {
        const store = yield* MailStore;
        const id = "f1" as FollowUpId;
        yield* store.insertFollowUp({
          id,
          accountId,
          messageIdHeader: "<old@example.com>",
          subject: "Invoice question",
          to: [bob],
          sentAt: new Date(Date.now() - 4 * day).toISOString() as IsoDateTime,
          remindAt: new Date(Date.now() - day).toISOString() as IsoDateTime,
        });
        const [followUp] = yield* client["followUps.list"]();
        expect(followUp?.due).toBe(true);

        yield* client["followUps.dismiss"]({ id });
        expect(yield* client["followUps.list"]()).toEqual([]);
        const error = yield* Effect.flip(client["followUps.dismiss"]({ id }));
        expect(error.reason).toBe("notFound");
      }),
    );
  });
});
